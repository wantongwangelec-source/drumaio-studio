import base64
import hashlib
import io
import json
import socket
import struct
import threading
import time
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from scripts import omr_studio as studio
from scripts.studio import lan_share


def _make_single_score_zip(name="LanDemo", bpm=120, include_bgm=True) -> bytes:
    grid = [[0] * 16 for _ in range(10)]
    grid[9][0] = 1   # Kick
    grid[7][4] = 1   # Snare
    pattern = {
        "id": f"lan-{name}",
        "name": name,
        "bpm": bpm,
        "timeSignature": [4, 4],
        "gridNoteValue": 16,
        "bars": 1,
        "drums": [
            "Crash 1", "Crash 2", "Hi-Hat Open", "Hi-Hat Closed", "Ride",
            "Tom 1", "Tom 2", "Snare", "Tom 3", "Kick",
        ],
        "grid": grid,
    }
    backup = {"version": "1.0.0", "exportedAt": 1700000000000, "pattern": pattern}
    if include_bgm:
        raw_mp3 = b"ID3" + b"\x00" * 256
        backup["bgmFile"] = {
            "id": f"bgm-{name}",
            "name": f"{name}.mp3",
            "size": len(raw_mp3),
            "type": "audio/mpeg",
            "data": base64.b64encode(raw_mp3).decode("ascii"),
            "byteLength": len(raw_mp3),
        }
        backup["bgmConfig"] = {"fileId": f"bgm-{name}", "offsetMs": -120, "volumePct": 70}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("pattern.json", json.dumps(backup).encode("utf-8"))
    return buf.getvalue()


@pytest.fixture
def lan_studio(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    (tmp_path / "music").mkdir()
    with studio.LOCK:
        studio.JOBS.clear()
    yield tmp_path
    lan_share.get_manager(studio).shutdown()
    with studio.LOCK:
        studio.JOBS.clear()


def test_frame_codec_and_mdns_roundtrip():
    payload = {"v": 1, "name": "Test.zip", "size": 1024}
    framed = lan_share.encode_frame(payload)
    a, b = socket.socketpair()
    try:
        a.sendall(framed)
        assert lan_share.read_frame(b) == payload
    finally:
        a.close()
        b.close()

    # Reject zero-length or oversized frames
    a, b = socket.socketpair()
    try:
        a.sendall((0).to_bytes(4, "big"))
        with pytest.raises(ValueError):
            lan_share.read_frame(b)
    finally:
        a.close()
        b.close()

    pkt = lan_share.build_service_announcement(
        instance_name="Drumaio-abcd1234",
        hostname="drumaio-host.local",
        port=45123,
        txt_pairs={"v": "1", "name": "Studio PC", "token": "0123456789abcdef0123"},
        ips=["192.168.1.44"],
    )
    peers = lan_share.parse_mdns_peers(pkt, sender_ip="192.168.1.44")
    assert len(peers) == 1
    assert peers[0]["name"] == "Studio PC"
    assert peers[0]["host"] == "192.168.1.44"
    assert peers[0]["port"] == 45123
    assert peers[0]["token"] == "0123456789abcdef0123"

    bad_pkt = lan_share.build_service_announcement(
        instance_name="Drumaio-short",
        hostname="bad-host.local",
        port=45124,
        txt_pairs={"v": "1", "name": "Bad", "token": "short"},
        ips=["192.168.1.50"],
    )
    assert lan_share.parse_mdns_peers(bad_pkt) == []


def test_offer_header_validation_rejects_untrusted_inputs():
    token = "0123456789abcdef0123"
    valid_hash = "a" * 64
    base = {"v": 1, "token": token, "name": "Groove.zip", "sender": "Phone", "size": 100, "sha256": valid_hash}
    assert lan_share.validate_offer_header(base, token)["name"] == "Groove.zip"
    assert lan_share.validate_offer_header(base, token)["displayName"] == "Groove"

    for bad in [
        {**base, "token": "wrong"},
        {**base, "name": "../evil.zip"},
        {**base, "name": "evil.txt"},
        {**base, "size": 0},
        {**base, "size": lan_share.MAX_FILE + 1},
        {**base, "sha256": "xyz"},
    ]:
        with pytest.raises(ValueError):
            lan_share.validate_offer_header(bad, token)


def test_receiver_answers_ephemeral_discovery_with_a_legacy_unicast_reply(lan_studio, monkeypatch):
    # Use ordinary loopback UDP for the responder. The initiating socket still uses an ephemeral port.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as responder, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as query_socket:
        responder.bind(("127.0.0.1", 0))
        responder.settimeout(0.2)
        query_socket.bind(("127.0.0.1", 0))
        query_socket.settimeout(1)
        monkeypatch.setattr(lan_share, "_open_mdns_socket", lambda bind_port=True: responder)
        receiver = lan_share.LanReceiver()
        info = receiver.start(studio)
        try:
            query = b"\x12\x34" + lan_share.build_ptr_query()[2:]
            query_socket.sendto(query, responder.getsockname())
            reply, _ = query_socket.recvfrom(4096)
            ident, _flags, questions, _answers, _, _ = struct.unpack("!HHHHHH", reply[:12])
            assert ident == 0x1234
            assert questions == 1 and reply[12:len(query)] == query[12:]
            peers = lan_share.parse_mdns_peers(reply, "127.0.0.1")
            assert len(peers) == 1
            assert peers[0]["port"] == info["port"]
            assert peers[0]["token"] == info["token"]
        finally:
            receiver.stop()


def test_receiver_reports_discovery_unavailable(lan_studio, monkeypatch):
    monkeypatch.setattr(lan_share, "_open_mdns_socket", lambda bind_port=True: None)
    receiver = lan_share.LanReceiver()
    try:
        info = receiver.start(studio)
        assert info["listening"] is False
        assert info["port"] == 0
        assert info["error"]
    finally:
        receiver.stop()


def test_discovery_combines_records_from_separate_native_responses():
    import ipaddress

    instance = f"Drumaio-Split.{lan_share.SERVICE_TYPE}"
    host = "drumaio-split.local."

    def response(owner, kind, payload):
        return (struct.pack("!6H", 0, 0x8400, 0, 1, 0, 0) + lan_share._encode_dns_name(owner)
                + struct.pack("!HHIH", kind, 1, 120, len(payload)) + payload)

    cache = lan_share.MdnsRecords()
    token = "0123456789abcdef0123"
    text = b"".join(bytes([len(item)]) + item for item in (b"v=1", b"name=Phone", f"token={token}".encode()))
    address = "192.168.1.44"
    assert not lan_share.parse_mdns_peers(response(instance, 33, struct.pack("!3H", 0, 0, 40000)
                                                      + lan_share._encode_dns_name(host)), address, cache)
    assert not lan_share.parse_mdns_peers(response(host, 1, ipaddress.IPv4Address(address).packed), address, cache)
    assert lan_share.parse_mdns_peers(response(instance, 16, text), address, cache) == [
        {"id": f"{address}:40000:{token[:8]}", "name": "Phone", "host": address, "port": 40000, "token": token},
    ]


def test_receiver_answers_bonjour_host_lookup_on_an_ephemeral_socket(lan_studio, monkeypatch):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as responder, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as phone:
        responder.bind(("127.0.0.1", 0))
        responder.settimeout(0.2)
        phone.settimeout(0.8)
        monkeypatch.setattr(lan_share, "_local_ipv4_addresses", lambda: ["127.0.0.1"])
        monkeypatch.setattr(lan_share, "_open_mdns_socket", lambda bind_port=True: responder)
        receiver = lan_share.LanReceiver()
        session = receiver.start(studio)
        try:
            hostname = f"drumaio-{session['token'][:8]}.local."
            question = lan_share._encode_dns_name(hostname) + struct.pack("!HH", 1, 1)
            query = struct.pack("!6H", 77, 0, 1, 0, 0, 0) + question
            phone.sendto(query, responder.getsockname())
            reply, _ = phone.recvfrom(4096)
            ident, _, qd, an, _, _ = struct.unpack("!6H", reply[:12])
            assert ident == 77 and qd == 1 and an > 0
            assert reply[12:len(query)] == question
        finally:
            receiver.stop()


def test_multicast_discovery_sends_from_each_available_interface(monkeypatch):
    from unittest.mock import Mock, call

    sock = Mock()
    monkeypatch.setattr(lan_share, "_local_ipv4_addresses", lambda: ["192.168.31.38", "172.20.16.1"])
    lan_share._send_mdns_multicast(sock, b"query")
    group = (lan_share.MDNS_GROUP, lan_share.MDNS_PORT)
    assert sock.method_calls == [
        call.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton("192.168.31.38")),
        call.sendto(b"query", group),
        call.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton("172.20.16.1")),
        call.sendto(b"query", group),
    ]


def test_broadcast_uses_legacy_discovery_then_completes_a_real_transfer(lan_studio, tmp_path, monkeypatch):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as responder:
        responder.bind(("127.0.0.1", 0))
        responder.settimeout(0.2)
        monkeypatch.setattr(lan_share, "MDNS_GROUP", "127.0.0.1")
        monkeypatch.setattr(lan_share, "MDNS_PORT", responder.getsockname()[1])
        monkeypatch.setattr(lan_share, "_local_ipv4_addresses", lambda: ["127.0.0.1"])
        open_socket = lan_share._open_mdns_socket
        monkeypatch.setattr(lan_share, "_open_mdns_socket", lambda bind_port=True: responder)
        receiver = lan_share.LanReceiver()
        receiver.start(studio)
        monkeypatch.setattr(lan_share, "_open_mdns_socket", lambda bind_port=True: None if bind_port else open_socket(False))
        broadcaster = lan_share.LanBroadcaster()
        score = tmp_path / "sender.zip"
        score.write_bytes(_make_single_score_zip("Sender", include_bgm=False))
        lan_share.import_lan_zip(studio, score, "Sender.zip")
        try:
            job = broadcaster.start(studio, "Sender", discovery_seconds=1)
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if receiver.status()["offer"] and broadcaster.status(job["jobId"])["peers"][0]["status"] == "waiting":
                    break
                time.sleep(0.02)
            assert receiver.status()["offer"]["name"] == "Sender"
            assert broadcaster.status(job["jobId"])["peers"][0]["status"] == "waiting"
            assert receiver.respond(receiver.status()["offer"]["id"], True)
            while time.monotonic() < deadline:
                result = broadcaster.status(job["jobId"])
                if result["state"] == "done":
                    break
                time.sleep(0.02)
            assert result["sent"] == 1
            assert receiver.status()["imported"]["name"] == "Sender (2)"
        finally:
            receiver.stop()
            broadcaster.cancel()


def test_lan_transfer_decline_accept_and_collision_safe_import(lan_studio, tmp_path, monkeypatch):
    # Fake audio conversion so test doesn't invoke real ffmpeg
    import scripts.omr_studio_import as imp
    monkeypatch.setattr(imp, "convert_audio", lambda raw, suffix: b"MP3-" + raw)

    receiver = lan_share.LanReceiver(idle_timeout=30.0)
    info = receiver.start(studio, enable_mdns=False)
    try:
        zip_bytes = _make_single_score_zip("LanDemo", bpm=118, include_bgm=True)
        zip_path = tmp_path / "LanDemo.zip"
        zip_path.write_bytes(zip_bytes)
        peer = {"id": "p1", "name": "Receiver", "host": "127.0.0.1", "port": info["port"], "token": info["token"]}

        # 1. Decline first offer: receiver stays listening and library stays empty
        broadcaster = lan_share.LanBroadcaster()
        declined_result = {}

        def _decline_when_ready():
            deadline = time.time() + 5
            while time.time() < deadline:
                st = receiver.status()
                if st["offer"]:
                    receiver.respond(st["offer"]["id"], False)
                    return
                time.sleep(0.02)

        t = threading.Thread(target=_decline_when_ready, daemon=True)
        t.start()
        declined_result["ok"] = lan_share.send_zip_to_peer(peer, zip_path, sender_name="SenderPC")
        t.join(timeout=5)
        assert declined_result["ok"] is False
        assert not (lan_studio / "music" / "LanDemo").exists()
        assert receiver.status()["listening"] is True

        # 2. Accept second offer: verifies hash, creates song + BGM, returns done ACK
        def _accept_when_ready():
            deadline = time.time() + 5
            while time.time() < deadline:
                st = receiver.status()
                if st["offer"]:
                    receiver.respond(st["offer"]["id"], True)
                    return
                time.sleep(0.02)

        t2 = threading.Thread(target=_accept_when_ready, daemon=True)
        t2.start()
        ok = lan_share.send_zip_to_peer(peer, zip_path, sender_name="SenderPC")
        t2.join(timeout=5)
        assert ok is True
        st = receiver.status()
        assert st["imported"] and st["imported"]["name"] == "LanDemo"
        assert (lan_studio / "music" / "LanDemo" / "annotated_grid.json").exists()
        assert (lan_studio / "music" / "LanDemo" / "LanDemo.audio.mp3").read_bytes().startswith(b"MP3-")

        # 3. Third offer with same name does not overwrite existing song
        t3 = threading.Thread(target=_accept_when_ready, daemon=True)
        t3.start()
        ok2 = lan_share.send_zip_to_peer(peer, zip_path, sender_name="SenderPC")
        t3.join(timeout=5)
        assert ok2 is True
        assert receiver.status()["imported"]["name"] == "LanDemo (2)"
        assert (lan_studio / "music" / "LanDemo (2)" / "annotated_grid.json").exists()
    finally:
        receiver.stop()


def test_lan_fastapi_endpoints_lifecycle_and_broadcast(lan_studio, monkeypatch):
    import scripts.omr_studio_import as imp
    monkeypatch.setattr(imp, "convert_audio", lambda raw, suffix: b"MP3-" + raw)
    # Seed a song to broadcast
    seed_zip = _make_single_score_zip("SeedSong", bpm=105, include_bgm=False)
    seed_path = lan_studio / "seed.zip"
    seed_path.write_bytes(seed_zip)
    imported_name = lan_share.import_lan_zip(studio, seed_path, "SeedSong.zip")
    assert imported_name == "SeedSong"

    # Keep the HTTP lifecycle test on loopback. Discovery is tested separately.
    start_receiver = lan_share.LanReceiver.start
    monkeypatch.setattr(lan_share.LanReceiver, "start", lambda self, target: start_receiver(self, target, enable_mdns=False))
    monkeypatch.setattr(lan_share, "_open_mdns_socket", lambda bind_port=True: None)

    with TestClient(studio.app, base_url="http://localhost") as client:
        start_res = client.post("/api/lan/receive/start")
        assert start_res.status_code == 200
        start_data = start_res.json()
        assert start_data["listening"] is True
        assert start_data["port"] > 0

        status_res = client.get("/api/lan/receive/status")
        assert status_res.status_code == 200
        assert status_res.json()["listening"] is True

        # Broadcast when no peers exist finishes cleanly as failed/no peers
        bc_res = client.post("/api/lan/broadcast/start", json={"name": "SeedSong"})
        assert bc_res.status_code == 200
        job_id = bc_res.json()["jobId"]
        deadline = time.time() + 6
        final_status = None
        while time.time() < deadline:
            r = client.get("/api/lan/broadcast/status", params={"jobId": job_id})
            assert r.status_code == 200
            final_status = r.json()
            if final_status["state"] in ("done", "failed", "cancelled"):
                break
            time.sleep(0.05)
        assert final_status and final_status["state"] == "failed"

        stop_res = client.post("/api/lan/receive/stop")
        assert stop_res.status_code == 200
        assert stop_res.json()["listening"] is False


def test_local_ipv4_addresses_skips_blocking_hostname_dns_on_posix(monkeypatch):
    monkeypatch.setattr(lan_share.sys, "platform", "darwin")
    monkeypatch.setattr(lan_share, "_posix_ipv4_addresses", lambda: ["192.168.1.50"], raising=False)
    monkeypatch.setattr(
        lan_share.socket,
        "getaddrinfo",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("must not call blocking getaddrinfo on POSIX")),
    )
    ips = lan_share._local_ipv4_addresses()
    assert "192.168.1.50" in ips
