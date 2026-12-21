"""Drummer-compatible LAN single-score transfer (`_drumaio._tcp` v1)."""
from __future__ import annotations

import atexit
from collections.abc import Callable
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import re
import select
import shutil
import socket
import struct
import sys
import tempfile
import threading
import time
import uuid

SERVICE_TYPE = "_drumaio._tcp.local."
MDNS_GROUP = "224.0.0.251"
MDNS_PORT = 5353
MAX_HEADER = 65536
MAX_FILE = 512 * 1024 * 1024
SOCKET_TIMEOUT = 120.0
DISCOVERY_SECONDS = 4.0
DEFAULT_IDLE_TIMEOUT = 25.0
CHUNK_SIZE = 65536
_SHA256_RE = re.compile(r"^[a-f0-9]{64}$")


def _default_device_name() -> str:
    raw = socket.gethostname() or "Drumaio Studio"
    cleaned = "".join(ch for ch in raw if ch == " " or not ch.isspace())
    return (cleaned or "Drumaio Studio")[:64]


def encode_frame(value: dict) -> bytes:
    body = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if not body or len(body) > MAX_HEADER:
        raise ValueError("Invalid LAN frame header size")
    return struct.pack("!I", len(body)) + body


def _recv_exact(sock: socket.socket, size: int) -> bytes:
    buf = bytearray()
    while len(buf) < size:
        chunk = sock.recv(size - len(buf))
        if not chunk:
            raise EOFError("Unexpected EOF while reading LAN frame")
        buf.extend(chunk)
    return bytes(buf)


def read_frame(sock: socket.socket) -> dict:
    prefix = _recv_exact(sock, 4)
    (length,) = struct.unpack("!I", prefix)
    if length <= 0 or length > MAX_HEADER:
        raise ValueError(f"Invalid LAN frame length: {length}")
    raw = _recv_exact(sock, length)
    obj = json.loads(raw.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("LAN frame payload must be a JSON object")
    return obj


def validate_offer_header(header: dict, expected_token: str) -> dict:
    if not isinstance(header, dict) or header.get("v") != 1:
        raise ValueError("Unsupported LAN protocol version")
    if header.get("token") != expected_token:
        raise ValueError("Invalid LAN session token")
    name = header.get("name")
    if (
        not isinstance(name, str)
        or not name
        or len(name) > 200
        or not name.lower().endswith(".zip")
        or "/" in name
        or "\\" in name
        or "\0" in name
        or name.startswith(".")
    ):
        raise ValueError("Invalid LAN score filename")
    sender = header.get("sender")
    if not isinstance(sender, str) or not sender.strip() or len(sender) > 64:
        raise ValueError("Invalid LAN sender name")
    size = header.get("size")
    if type(size) is not int or size <= 0 or size > MAX_FILE:
        raise ValueError("Invalid LAN file size")
    digest = header.get("sha256")
    if not isinstance(digest, str) or not _SHA256_RE.match(digest):
        raise ValueError("Invalid LAN checksum")
    display_name = header.get("displayName", name[:-4])
    if (not isinstance(display_name, str) or not display_name.strip()
            or len(display_name) > 200 or any(ord(c) < 32 for c in display_name)):
        raise ValueError("Invalid LAN score display name")
    return {
        "name": name,
        "displayName": display_name,
        "sender": sender.strip()[:64],
        "size": size,
        "sha256": digest,
    }


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(CHUNK_SIZE)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


# ---------- Pure-Python RFC 6762 / 6763 mDNS Helpers ----------

def _encode_dns_name(name: str) -> bytes:
    labels = [lbl for lbl in name.rstrip(".").split(".") if lbl]
    out = bytearray()
    for lbl in labels:
        raw = lbl.encode("utf-8")[:63]
        out.append(len(raw))
        out.extend(raw)
    out.append(0)
    return bytes(out)


def _read_dns_name(packet: bytes, offset: int) -> tuple[str, int]:
    labels: list[str] = []
    jumped = False
    end_offset = offset
    seen: set[int] = set()
    while offset < len(packet):
        if offset in seen:
            raise ValueError("DNS name pointer loop")
        seen.add(offset)
        length = packet[offset]
        if length == 0:
            if not jumped:
                end_offset = offset + 1
            break
        if (length & 0xC0) == 0xC0:
            if offset + 1 >= len(packet):
                raise ValueError("Truncated DNS pointer")
            ptr = ((length & 0x3F) << 8) | packet[offset + 1]
            if not jumped:
                end_offset = offset + 2
                jumped = True
            offset = ptr
            continue
        if length > 63 or offset + 1 + length > len(packet):
            raise ValueError("Invalid DNS label")
        labels.append(packet[offset + 1 : offset + 1 + length].decode("utf-8", errors="replace"))
        offset += 1 + length
        if not jumped:
            end_offset = offset
    return ".".join(labels) + ".", end_offset


def build_ptr_query(service_type: str = SERVICE_TYPE, *, query_id: int = 0) -> bytes:
    header = struct.pack("!HHHHHH", query_id, 0x0000, 1, 0, 0, 0)
    question = _encode_dns_name(service_type) + struct.pack("!HH", 12, 1)
    return header + question


def build_service_announcement(
    instance_name: str,
    hostname: str,
    port: int,
    txt_pairs: dict[str, str],
    ips: list[str],
    ttl: int = 120,
    *,
    legacy_id: int | None = None,
    questions: tuple[bytes, ...] = (),
) -> bytes:
    svc = SERVICE_TYPE
    full_instance = f"{instance_name}.{svc}" if not instance_name.endswith(".") else instance_name
    host_fqdn = hostname if hostname.endswith(".") else f"{hostname}."
    unique_class = 0x8001 if legacy_id is None else 1
    if legacy_id is not None:
        ttl = min(ttl, 10)

    records: list[bytes] = []
    # PTR record
    ptr_rdata = _encode_dns_name(full_instance)
    records.append(_encode_dns_name(svc) + struct.pack("!HHIH", 12, 1, ttl, len(ptr_rdata)) + ptr_rdata)
    # SRV record
    srv_rdata = struct.pack("!HHH", 0, 0, port) + _encode_dns_name(host_fqdn)
    records.append(_encode_dns_name(full_instance) + struct.pack("!HHIH", 33, unique_class, ttl, len(srv_rdata)) + srv_rdata)
    # TXT record
    txt_buf = bytearray()
    for k, v in txt_pairs.items():
        entry = f"{k}={v}".encode("utf-8")[:255]
        txt_buf.append(len(entry))
        txt_buf.extend(entry)
    if not txt_buf:
        txt_buf.append(0)
    records.append(_encode_dns_name(full_instance) + struct.pack("!HHIH", 16, unique_class, ttl, len(txt_buf)) + bytes(txt_buf))
    # A records
    for ip in ips:
        try:
            packed_ip = socket.inet_aton(ip)
        except OSError:
            continue
        records.append(_encode_dns_name(host_fqdn) + struct.pack("!HHIH", 1, unique_class, ttl, 4) + packed_ip)

    header = struct.pack("!HHHHHH", legacy_id or 0, 0x8400, len(questions), len(records), 0, 0)
    return header + b"".join(questions) + b"".join(records)


@dataclass
class MdnsRecords:
    services: dict[str, tuple[int, str]] = field(default_factory=dict)
    text: dict[str, dict[str, str]] = field(default_factory=dict)
    addresses: dict[str, list[str]] = field(default_factory=dict)


def parse_mdns_peers(
    packet: bytes, sender_ip: str = "", records: MdnsRecords | None = None,
) -> list[dict]:
    if len(packet) < 12:
        return []
    try:
        _txid, flags, qdcount, ancount, nscount, arcount = struct.unpack("!HHHHHH", packet[:12])
        if (flags & 0x8000) == 0:
            return []
        offset = 12
        for _ in range(qdcount):
            _, offset = _read_dns_name(packet, offset)
            if offset + 4 > len(packet):
                return []
            offset += 4

        records = records if records is not None else MdnsRecords()
        srv_by_name, txt_by_name, a_by_name = records.services, records.text, records.addresses
        svc_suffix = f".{SERVICE_TYPE}".lower()
        total_rr = ancount + nscount + arcount
        for _ in range(total_rr):
            if offset >= len(packet):
                break
            rrname, offset = _read_dns_name(packet, offset)
            if offset + 10 > len(packet):
                break
            rtype, _rclass, ttl, rdlen = struct.unpack("!HHIH", packet[offset : offset + 10])
            offset += 10
            if offset + rdlen > len(packet):
                break
            rdata_start = offset
            rdata = packet[rdata_start : rdata_start + rdlen]
            offset += rdlen
            key = rrname.lower()
            if rtype == 33 and rdlen > 6 and key.endswith(svc_suffix):  # SRV
                if not ttl:
                    srv_by_name.pop(key, None)
                    continue
                _prio, _weight, port = struct.unpack("!HHH", rdata[:6])
                target, _ = _read_dns_name(packet, rdata_start + 6)
                srv_by_name[key] = (port, target.lower())
            elif rtype == 16 and key.endswith(svc_suffix):  # TXT
                if not ttl:
                    txt_by_name.pop(key, None)
                    continue
                pos = 0
                pairs: dict[str, str] = {}
                while pos < len(rdata):
                    slen = rdata[pos]
                    pos += 1
                    if pos + slen > len(rdata):
                        break
                    item = rdata[pos : pos + slen].decode("utf-8", errors="replace")
                    pos += slen
                    if "=" in item:
                        k, v = item.split("=", 1)
                        pairs[k] = v
                if pairs:
                    txt_by_name[key] = pairs
            elif rtype == 1 and rdlen == 4:  # A
                ip = socket.inet_ntoa(rdata)
                addresses = a_by_name.setdefault(key, [])
                if ttl and ip not in addresses:
                    addresses.append(ip)
                if not ttl and ip in addresses:
                    addresses.remove(ip)

        peers: list[dict] = []
        for inst_key, (port, target_host) in srv_by_name.items():
            if not inst_key.endswith(svc_suffix) or port <= 0:
                continue
            txt = txt_by_name.get(inst_key)
            if not txt or txt.get("v") != "1":
                continue
            token = txt.get("token", "")
            name = (txt.get("name") or "").strip()
            if len(token) < 16 or not name:
                continue
            ips = a_by_name.get(target_host) or ([] if not sender_ip else [sender_ip])
            host = sender_ip if sender_ip in ips else next(
                (ip for ip in ips if not ip.startswith("127.")), ips[0] if ips else "",
            )
            if not host:
                continue
            peers.append({
                "id": f"{host}:{port}:{token[:8]}",
                "name": name[:64],
                "host": host,
                "port": port,
                "token": token,
            })
        return peers
    except (ValueError, struct.error, OSError):
        return []


def _posix_ipv4_addresses() -> list[str]:
    import ctypes
    import ctypes.util

    class _IfAddrs(ctypes.Structure):
        pass

    _IfAddrs._fields_ = [
        ("ifa_next", ctypes.POINTER(_IfAddrs)),
        ("ifa_name", ctypes.c_char_p),
        ("ifa_flags", ctypes.c_uint),
        ("ifa_addr", ctypes.c_void_p),
        ("ifa_netmask", ctypes.c_void_p),
        ("ifa_ifu", ctypes.c_void_p),
        ("ifa_data", ctypes.c_void_p),
    ]

    libc = ctypes.CDLL(ctypes.util.find_library("c") or None)
    getifaddrs = libc.getifaddrs
    getifaddrs.argtypes = [ctypes.POINTER(ctypes.POINTER(_IfAddrs))]
    getifaddrs.restype = ctypes.c_int
    freeifaddrs = libc.freeifaddrs
    freeifaddrs.argtypes = [ctypes.POINTER(_IfAddrs)]
    freeifaddrs.restype = None

    head = ctypes.POINTER(_IfAddrs)()
    if getifaddrs(ctypes.byref(head)) != 0:
        return []
    ips: list[str] = []
    has_sa_len = sys.platform == "darwin" or "bsd" in sys.platform
    try:
        cur = head
        while cur:
            entry = cur.contents
            if (entry.ifa_flags & 0x1) and not (entry.ifa_flags & 0x8) and entry.ifa_addr:
                raw2 = ctypes.string_at(entry.ifa_addr, 2)
                family = raw2[1] if has_sa_len else struct.unpack_from("H", raw2, 0)[0]
                if family == socket.AF_INET:
                    raw = ctypes.string_at(entry.ifa_addr, 8)
                    ip = socket.inet_ntoa(raw[4:8])
                    if ip and not ip.startswith("127.") and ip not in ips:
                        ips.append(ip)
            cur = entry.ifa_next
    finally:
        freeifaddrs(head)
    return ips


def _local_ipv4_addresses() -> list[str]:
    found: list[str] = []
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("192.0.2.1", 80))
            ip = probe.getsockname()[0]
            if ip and not ip.startswith("127."):
                found.append(ip)
        finally:
            probe.close()
    except OSError:
        pass
    if sys.platform == "win32":
        try:
            for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
                ip = info[4][0]
                if ip and not ip.startswith("127.") and ip not in found:
                    found.append(ip)
        except OSError:
            pass
    else:
        try:
            for ip in _posix_ipv4_addresses():
                if ip and not ip.startswith("127.") and ip not in found:
                    found.append(ip)
        except Exception:
            pass
    return found or ["127.0.0.1"]


def _open_mdns_socket(bind_port: bool = True) -> socket.socket | None:
    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if hasattr(socket, "SO_REUSEPORT"):
            try:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
            except OSError:
                pass
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
        if bind_port:
            sock.bind(("", MDNS_PORT))
            joined = False
            for address in _local_ipv4_addresses():
                try:
                    mreq = socket.inet_aton(MDNS_GROUP) + socket.inet_aton(address)
                    sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
                    joined = True
                except OSError:
                    continue
            if not joined:
                raise OSError("No IPv4 interface can receive LAN discovery")
        else:
            sock.bind(("", 0))
        sock.settimeout(0.4)
        return sock
    except OSError:
        if sock is not None:
            sock.close()
        return None


def _send_mdns_multicast(
    sock: socket.socket, packet: bytes, *, interface: str | None = None,
) -> bool:
    sent = False
    for address in [interface] if interface else _local_ipv4_addresses():
        try:
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(address))
            sock.sendto(packet, (MDNS_GROUP, MDNS_PORT))
            sent = True
        except OSError:
            continue
    return sent


def _mdns_questions(packet: bytes, count: int) -> list[tuple[str, int, int]]:
    offset = 12
    questions = []
    for _ in range(count):
        name, offset = _read_dns_name(packet, offset)
        if offset + 4 > len(packet):
            raise ValueError("Truncated DNS question")
        kind, qclass = struct.unpack_from("!HH", packet, offset)
        offset += 4
        questions.append((name, kind, qclass))
    return questions


def _discover_mdns_peers(stopped: threading.Event, seconds: float):
    multicast = _open_mdns_socket(bind_port=True)
    legacy = _open_mdns_socket(bind_port=False)
    sockets = [sock for sock in (multicast, legacy) if sock is not None]
    if not sockets:
        raise OSError("无法启动局域网发现，请检查网络权限 / Cannot start LAN discovery. Check local network permissions.")

    # Use both sources. A legacy query can get a solicited unicast reply even when
    # this process cannot receive unsolicited multicast under the host firewall.
    legacy_id = int.from_bytes(os.urandom(2), "big") or 1
    queries = {sock: build_ptr_query(query_id=legacy_id if sock is legacy else 0) for sock in sockets}
    records_by_sender: dict[str, MdnsRecords] = {}
    deadline = time.monotonic() + max(0.2, seconds)
    next_query = 0.0
    try:
        while not stopped.is_set() and time.monotonic() < deadline:
            now = time.monotonic()
            if now >= next_query:
                sent = [_send_mdns_multicast(sock, queries[sock]) for sock in sockets]
                if not any(sent):
                    raise OSError("无法发送局域网发现请求 / Could not send a LAN discovery query")
                next_query = now + 1.0
            ready, _, _ = select.select(sockets, [], [], 0.25)
            for sock in ready:
                try:
                    packet, source = sock.recvfrom(9000)
                except OSError:
                    continue
                if sock is legacy and (len(packet) < 12 or struct.unpack_from("!H", packet)[0] != legacy_id):
                    continue
                records = records_by_sender.setdefault(source[0], MdnsRecords())
                yield from parse_mdns_peers(packet, sender_ip=source[0], records=records)
    finally:
        for sock in sockets:
            sock.close()


# ---------- Score Import & Transfer ----------

def _sanitize_song_base(studio, offer_name: str, backup: dict) -> str:
    raw_title = (backup.get("pattern") or {}).get("name") or Path(offer_name).stem or "SharedScore"
    cleaned = re.sub(r'[\\/:*?"<>|\0]+', "-", str(raw_title).strip()).lstrip("~").strip()
    return studio.valid_name(cleaned) or "SharedScore"


def _pick_non_colliding_name(studio, base: str) -> str:
    if not (studio.song_dir(base).exists() or studio.root_video(base).exists()):
        return base
    idx = 2
    while True:
        candidate = f"{base} ({idx})"
        if not (studio.song_dir(candidate).exists() or studio.root_video(candidate).exists()):
            return candidate
        idx += 1


def import_lan_zip(studio, zip_path: Path, offer_name: str) -> str:
    from scripts import omr_studio_import as imp
    try:
        from document import read_document
    except ModuleNotFoundError:
        from scripts.document import read_document

    size = zip_path.stat().st_size
    if size <= 0 or size > MAX_FILE:
        raise ValueError("Invalid ZIP size")
    raw = zip_path.read_bytes()
    backup, metadata = read_document(raw, require_manifest=False)
    result = {
        **backup,
        "format": "zip",
        "offsetMs": (backup.get("bgmConfig") or {}).get("offsetMs", 0),
        "document": backup,
        "studio": metadata or (backup.get("pattern") or {}).get("documentData"),
        "raw": raw,
    }
    base = _sanitize_song_base(studio, offer_name, backup)
    with imp.IMPORT_LOCK:
        target_name = _pick_non_colliding_name(studio, base)
        imp.create_score(studio, target_name, f"{target_name}.zip", result)
    return target_name


def send_zip_to_peer(
    peer: dict,
    zip_path: Path,
    sender_name: str,
    timeout: float = SOCKET_TIMEOUT,
    stop_event: threading.Event | None = None,
    on_status: Callable[[str], None] | None = None,
    *,
    song_name: str | None = None,
) -> bool:
    size = zip_path.stat().st_size
    if size <= 0 or size > MAX_FILE:
        return False
    digest = sha256_file(zip_path)
    display_name = (song_name or zip_path.stem)[:200]
    stem = display_name.replace("\\", "_").replace("/", "_").lstrip(".")[:196]
    filename = (stem or "Score") + ".zip"
    try:
        with socket.create_connection((peer["host"], int(peer["port"])), timeout=min(timeout, 8.0)) as sock:
            sock.settimeout(timeout)
            sock.sendall(encode_frame({
                "v": 1,
                "name": filename,
                "displayName": display_name,
                "size": size,
                "sha256": digest,
                "sender": sender_name[:64] or "Drumaio Studio",
                "token": peer["token"],
            }))
            if on_status:
                on_status("waiting")
            reply = read_frame(sock)
            if reply.get("status") != "accept":
                if on_status and reply.get("status") == "rejected":
                    on_status("rejected")
                return False
            if on_status:
                on_status("sending")
            with zip_path.open("rb") as fh:
                while chunk := fh.read(CHUNK_SIZE):
                    if stop_event and stop_event.is_set():
                        return False
                    sock.sendall(chunk)
            return read_frame(sock).get("status") == "done"
    except (OSError, ValueError, EOFError, json.JSONDecodeError):
        return False


# ---------- Receiver & Broadcaster Lifecycles ----------

class LanReceiver:
    def __init__(self, idle_timeout: float = DEFAULT_IDLE_TIMEOUT):
        self.idle_timeout = idle_timeout
        self._lock = threading.RLock()
        self._studio = None
        self._listening = False
        self._token = ""
        self._device_name = _default_device_name()
        self._port = 0
        self._server_sock: socket.socket | None = None
        self._mdns_sock: socket.socket | None = None
        self._stop_event = threading.Event()
        self._busy = False
        self._state = "idle"
        self._offer: dict | None = None
        self._offer_event: threading.Event | None = None
        self._offer_accepted = False
        self._imported: dict | None = None
        self._error: str | None = None
        self._last_poll_at = 0.0
        self._active_client: socket.socket | None = None

    def start(self, studio, enable_mdns: bool = True) -> dict:
        with self._lock:
            self._studio = studio
            self._last_poll_at = time.monotonic()
            if self._listening and self._server_sock:
                return self._snapshot_locked()
            self._stop_event = threading.Event()
            self._token = uuid.uuid4().hex
            self._device_name = _default_device_name()
            self._state = "idle"
            self._offer = None
            self._imported = None
            self._error = None
            self._busy = False

            if enable_mdns:
                self._mdns_sock = _open_mdns_socket(bind_port=True)
                if self._mdns_sock is None:
                    self._state = "error"
                    self._error = "无法启动局域网发现，请检查网络权限 / Cannot start LAN discovery. Check local network permissions."
                    return self._snapshot_locked()

            srv = None
            try:
                srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                srv.bind(("0.0.0.0" if enable_mdns else "127.0.0.1", 0))
                srv.listen(4)
                srv.settimeout(0.5)
            except OSError as exc:
                if srv is not None:
                    srv.close()
                self.stop()
                self._state = "error"
                self._error = f"无法启动局域网接收 / Cannot start LAN receiver: {exc}"
                return self._snapshot_locked()
            self._server_sock = srv
            self._port = srv.getsockname()[1]
            self._listening = True

            if self._mdns_sock is not None:
                self._send_announcement_locked(ttl=120)
                threading.Thread(target=self._mdns_loop, args=(self._mdns_sock, self._stop_event), daemon=True).start()

            threading.Thread(target=self._accept_loop, args=(srv, self._stop_event), daemon=True).start()
            if self.idle_timeout > 0:
                threading.Thread(target=self._watchdog_loop, args=(self._stop_event,), daemon=True).start()
            return self._snapshot_locked()

    def stop(self) -> dict:
        with self._lock:
            was_listening = self._listening
            self._listening = False
            self._stop_event.set()
            if self._offer_event is not None:
                self._offer_accepted = False
                self._offer_event.set()
            if self._mdns_sock is not None:
                if was_listening and self._port:
                    try:
                        self._send_announcement_locked(ttl=0)
                    except OSError:
                        pass
                try:
                    self._mdns_sock.close()
                except OSError:
                    pass
                self._mdns_sock = None
            if self._server_sock is not None:
                try:
                    self._server_sock.close()
                except OSError:
                    pass
                self._server_sock = None
            if self._active_client is not None:
                try:
                    self._active_client.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                try:
                    self._active_client.close()
                except OSError:
                    pass
                self._active_client = None
            self._offer = None
            self._offer_event = None
            self._busy = False
            self._state = "idle"
            return self._snapshot_locked()

    def status(self) -> dict:
        with self._lock:
            self._last_poll_at = time.monotonic()
            return self._snapshot_locked()

    def respond(self, offer_id: str, accept: bool) -> bool:
        with self._lock:
            if not self._offer or self._offer["id"] != offer_id or self._offer_event is None:
                return False
            self._offer_accepted = bool(accept)
            if accept:
                self._state = "receiving"
            self._offer_event.set()
            return True

    def _snapshot_locked(self) -> dict:
        return {
            "listening": self._listening,
            "deviceName": self._device_name,
            "port": self._port if self._listening else 0,
            "token": self._token if self._listening else "",
            "state": self._state,
            "offer": dict(self._offer) if self._offer else None,
            "imported": dict(self._imported) if self._imported else None,
            "error": self._error,
        }

    def _send_announcement_locked(
        self, ttl: int = 120, *, legacy_id: int | None = None, questions: tuple[bytes, ...] = (),
        destination: tuple[str, int] | None = None,
    ) -> None:
        if not self._mdns_sock or not self._port:
            return
        ips = _local_ipv4_addresses()
        instance, host = self._dns_names()

        def packet(addresses: list[str]) -> bytes:
            return build_service_announcement(
                instance, host, self._port,
                {"v": "1", "name": self._device_name, "token": self._token},
                addresses, ttl, legacy_id=legacy_id, questions=questions,
            )

        if destination:
            try:
                self._mdns_sock.sendto(packet(ips), destination)
            except OSError:
                pass
        else:
            for ip in ips:
                _send_mdns_multicast(self._mdns_sock, packet([ip]), interface=ip)

    def _dns_names(self) -> tuple[str, str]:
        return f"Drumaio-{self._token[:12]}.{SERVICE_TYPE}", f"drumaio-{self._token[:8]}.local."

    def _respond_to_mdns_locked(self, packet: bytes, source: tuple[str, int]) -> None:
        if len(packet) < 12:
            return
        txid, flags, count, *_ = struct.unpack_from("!6H", packet)
        if flags & 0x8000 or not count:
            return
        instance, host = self._dns_names()
        accepted_types = {SERVICE_TYPE: (12, 255), instance.lower(): (16, 33, 255), host: (1, 255)}
        questions = _mdns_questions(packet, count)
        matched_classes = [
            qclass for name, kind, qclass in questions
            if kind in accepted_types.get(name.lower(), ()) and (qclass & 0x7FFF) == 1
        ]
        if not matched_classes:
            return
        if source[1] != MDNS_PORT:
            encoded = tuple(_encode_dns_name(name) + struct.pack("!HH", kind, qclass) for name, kind, qclass in questions)
            self._send_announcement_locked(legacy_id=txid, questions=encoded, destination=source)
        elif all(qclass & 0x8000 for qclass in matched_classes):
            self._send_announcement_locked(destination=source)
        else:
            self._send_announcement_locked()

    def _mdns_loop(self, sock: socket.socket, stopped: threading.Event) -> None:
        next_announce = time.monotonic() + 20.0
        while not stopped.is_set():
            try:
                data, addr = sock.recvfrom(9000)
                with self._lock:
                    if stopped.is_set():
                        break
                    self._respond_to_mdns_locked(data, addr)
            except ValueError:
                pass
            except socket.timeout:
                pass
            except OSError:
                with self._lock:
                    if not stopped.is_set():
                        self.stop()
                        self._state = "error"
                        self._error = "局域网发现已中断 / LAN discovery stopped unexpectedly"
                break
            now = time.monotonic()
            if now >= next_announce:
                with self._lock:
                    if not stopped.is_set():
                        self._send_announcement_locked(ttl=120)
                next_announce = now + 20.0

    def _watchdog_loop(self, stopped: threading.Event) -> None:
        while not stopped.wait(2.0):
            with self._lock:
                if stopped.is_set():
                    break
                if time.monotonic() - self._last_poll_at > self.idle_timeout:
                    self.stop()
                    break

    def _accept_loop(self, srv: socket.socket, stopped: threading.Event) -> None:
        while not stopped.is_set():
            try:
                client, _addr = srv.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            with self._lock:
                if stopped.is_set() or self._busy:
                    try:
                        client.close()
                    except OSError:
                        pass
                    continue
                self._busy = True
                self._active_client = client
            threading.Thread(target=self._handle_client, args=(client, stopped), daemon=True).start()

    def _handle_client(self, client: socket.socket, stopped: threading.Event) -> None:
        tmp_path: Path | None = None
        try:
            client.settimeout(SOCKET_TIMEOUT)
            with self._lock:
                expected_token = self._token
                studio = self._studio
            header = validate_offer_header(read_frame(client), expected_token)
            offer_id = uuid.uuid4().hex
            offer_event = threading.Event()
            with self._lock:
                if stopped.is_set():
                    return
                self._offer = {
                    "id": offer_id,
                    "name": header["displayName"],
                    "sender": header["sender"],
                    "size": header["size"],
                }
                self._offer_event = offer_event
                self._offer_accepted = False
                self._error = None
                self._state = "offering"

            if not offer_event.wait(SOCKET_TIMEOUT):
                try:
                    client.sendall(encode_frame({"status": "rejected"}))
                except OSError:
                    pass
                return

            with self._lock:
                if stopped.is_set():
                    return
                accepted = self._offer_accepted
                self._offer_event = None
                if not accepted:
                    self._offer = None
                    self._state = "idle"
            if not accepted:
                try:
                    client.sendall(encode_frame({"status": "rejected"}))
                except OSError:
                    pass
                return

            client.sendall(encode_frame({"status": "accept"}))
            fd, raw_tmp = tempfile.mkstemp(prefix="drumaio-lan-", suffix=".zip")
            os.close(fd)
            tmp_path = Path(raw_tmp)
            remaining = header["size"]
            digest = hashlib.sha256()
            with tmp_path.open("wb") as out:
                while remaining > 0:
                    chunk = client.recv(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        raise EOFError("Incomplete LAN transfer")
                    out.write(chunk)
                    digest.update(chunk)
                    remaining -= len(chunk)
            if digest.hexdigest() != header["sha256"]:
                raise ValueError("LAN transfer SHA-256 mismatch")
            if stopped.is_set():
                return

            imported_name = import_lan_zip(studio, tmp_path, header["name"])
            with self._lock:
                if stopped.is_set():
                    return
                self._imported = {
                    "offerId": offer_id,
                    "name": imported_name,
                    "sender": header["sender"],
                }
                self._offer = None
                self._state = "imported"
                self._active_client = None
                self._busy = False
            client.sendall(encode_frame({"status": "done"}))
        except (OSError, ValueError, EOFError, json.JSONDecodeError) as exc:
            try:
                client.sendall(encode_frame({"status": "error"}))
            except OSError:
                pass
            with self._lock:
                if not stopped.is_set() and self._active_client is client:
                    self._error = str(exc)
                    self._offer = None
                    self._state = "idle"
        finally:
            with self._lock:
                if self._active_client is client:
                    self._offer_event = None
                    self._offer = None
                    if self._state in ("offering", "receiving"):
                        self._state = "idle"
                    self._active_client = None
                    self._busy = False
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)
            try:
                client.close()
            except OSError:
                pass


class LanBroadcaster:
    def __init__(self):
        self._lock = threading.RLock()
        self._jobs: dict[str, dict] = {}
        self._stops: dict[str, threading.Event] = {}

    def start(
        self,
        studio,
        song_name: str,
        *,
        exclude_token: str = "",
        peers_override: list[dict] | None = None,
        discovery_seconds: float = DISCOVERY_SECONDS,
        expand_shuffle: bool = False,
    ) -> dict:
        from scripts import score_formats

        zip_src = score_formats.export_score(studio, song_name, "zip", expand_shuffle=expand_shuffle)
        fd, raw_tmp = tempfile.mkstemp(prefix="drumaio-lan-send-", suffix=".zip")
        os.close(fd)
        zip_copy = Path(raw_tmp)
        shutil.copyfile(zip_src, zip_copy)

        job_id = uuid.uuid4().hex
        stop_ev = threading.Event()
        job = {
            "jobId": job_id,
            "name": song_name,
            "state": "searching",
            "peers": [],
            "sent": 0,
            "failed": 0,
            "error": None,
        }
        with self._lock:
            self._jobs[job_id] = job
            self._stops[job_id] = stop_ev

        threading.Thread(
            target=self._run_job,
            args=(job_id, song_name, zip_copy, exclude_token, peers_override, discovery_seconds, stop_ev),
            daemon=True,
        ).start()
        return self.status(job_id) or dict(job)

    def status(self, job_id: str) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            return {**job, "peers": [dict(p) for p in job["peers"]]}

    def cancel(self, job_id: str | None = None) -> bool:
        with self._lock:
            targets = [job_id] if job_id else list(self._stops.keys())
            found = False
            for jid in targets:
                ev = self._stops.get(jid)
                if ev:
                    ev.set()
                    found = True
                job = self._jobs.get(jid)
                if job and job["state"] in ("searching", "sending"):
                    job["state"] = "cancelled"
            return found

    def _run_job(
        self,
        job_id: str,
        song_name: str,
        zip_copy: Path,
        exclude_token: str,
        peers_override: list[dict] | None,
        discovery_seconds: float,
        stop_ev: threading.Event,
    ) -> None:
        sender_name = _default_device_name()
        try:
            discovered: dict[str, dict] = {}
            threads: list[threading.Thread] = []

            def invite_peer(peer: dict) -> None:
                tok = peer["token"]
                if not tok or tok == exclude_token:
                    return
                with self._lock:
                    if tok in discovered:
                        return
                    entry = {"id": peer["id"], "name": peer["name"], "status": "connecting"}
                    discovered[tok] = entry
                    job = self._jobs[job_id]
                    job["peers"].append(entry)
                    if job["state"] == "searching":
                        job["state"] = "sending"

                def update_status(status: str) -> None:
                    with self._lock:
                        entry["status"] = status

                def _send() -> None:
                    ok = send_zip_to_peer(peer, zip_copy, sender_name, stop_event=stop_ev,
                                          on_status=update_status, song_name=song_name)
                    with self._lock:
                        job = self._jobs[job_id]
                        if entry["status"] != "rejected":
                            entry["status"] = "done" if ok else "error"
                        if ok:
                            job["sent"] += 1
                        else:
                            job["failed"] += 1

                th = threading.Thread(target=_send, daemon=True)
                threads.append(th)
                th.start()

            if peers_override is not None:
                for p in peers_override:
                    if stop_ev.is_set():
                        break
                    invite_peer(p)
            else:
                for peer in _discover_mdns_peers(stop_ev, discovery_seconds):
                    invite_peer(peer)

            for th in threads:
                th.join(timeout=SOCKET_TIMEOUT + 5.0)

            with self._lock:
                job = self._jobs[job_id]
                if stop_ev.is_set():
                    job["state"] = "cancelled"
                elif job["sent"] > 0:
                    job["state"] = "done"
                else:
                    job["state"] = "failed"
                    if not job["peers"]:
                        job["error"] = "未发现局域网接收设备 / No LAN receivers found"
        except Exception as exc:  # noqa: BLE001
            with self._lock:
                job = self._jobs[job_id]
                job["state"] = "failed"
                job["error"] = str(exc)
        finally:
            zip_copy.unlink(missing_ok=True)


class LanShareManager:
    def __init__(self):
        self.receiver = LanReceiver()
        self.broadcaster = LanBroadcaster()

    def shutdown(self) -> None:
        self.broadcaster.cancel()
        self.receiver.stop()


_MANAGERS: dict[int, LanShareManager] = {}
_MANAGER_LOCK = threading.Lock()


def get_manager(studio=None) -> LanShareManager:
    key = id(studio) if studio is not None else 0
    with _MANAGER_LOCK:
        mgr = _MANAGERS.get(key)
        if mgr is None:
            mgr = LanShareManager()
            _MANAGERS[key] = mgr
        return mgr


def _shutdown_all() -> None:
    with _MANAGER_LOCK:
        for mgr in _MANAGERS.values():
            mgr.shutdown()


atexit.register(_shutdown_all)
