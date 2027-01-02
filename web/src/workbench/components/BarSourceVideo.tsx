import { useEffect, useRef, useState } from "react";

export function BarSourceVideo({ src, poster, label, unavailable, startTime, loopRange, readTime, playbackRate, controls, autoPlay }: {
  src: string;
  poster?: string;
  label: string;
  unavailable: string;
  startTime: number;
  loopRange?: [number, number];
  readTime?: () => number | undefined;
  playbackRate: number;
  controls?: boolean;
  autoPlay?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let playPending = false;
    const rawLoopStart = loopRange ? Math.max(0, loopRange[0]) : undefined;
    const rawLoopEnd = loopRange ? loopRange[1] : undefined;
    const hasLoop =
      !readTime &&
      rawLoopStart !== undefined &&
      rawLoopEnd !== undefined &&
      Number.isFinite(rawLoopStart) &&
      Number.isFinite(rawLoopEnd) &&
      rawLoopEnd > rawLoopStart + 0.01;

    const resolveLoopBounds = () => {
      if (!hasLoop || rawLoopStart === undefined || rawLoopEnd === undefined) return null;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      const safeStart = Math.min(dur, rawLoopStart);
      const safeEnd = Math.min(dur, rawLoopEnd);
      return safeEnd > safeStart + 0.01 ? { start: safeStart, end: safeEnd } : null;
    };

    const requestPlay = () => {
      if (!video.paused || playPending) return;
      playPending = true;
      const res = video.play?.();
      if (res && typeof res.finally === "function") {
        void res.catch(() => {}).finally(() => { playPending = false; });
      } else {
        playPending = false;
      }
    };

    const sync = () => {
      if (video.readyState < 1) return;
      const bounds = resolveLoopBounds();
      const live = readTime?.();
      const baseTarget = live ?? startTime;
      const target = bounds
        ? (baseTarget >= bounds.start && baseTarget < bounds.end - 0.015 ? baseTarget : bounds.start)
        : Math.min(video.duration || Infinity, Math.max(0, baseTarget));
      if (!video.seeking && (video.paused || Math.abs(video.currentTime - target) > 0.16)) {
        if (video.currentTime !== target) video.currentTime = target;
      }
      video.playbackRate = playbackRate;
      if (!readTime) {
        if (autoPlay && bounds) requestPlay();
        return;
      }
      if (live === undefined || live < 0 || target >= video.duration) {
        if (!video.paused) video.pause();
        return;
      }
      requestPlay();
    };

    const checkLoop = () => {
      if (video.readyState < 1 || video.seeking) return;
      const bounds = resolveLoopBounds();
      if (!bounds) return;
      if (video.ended || video.currentTime >= bounds.end - 0.015) {
        const wasEnded = video.ended;
        video.currentTime = bounds.start;
        if (wasEnded || !video.paused || autoPlay) requestPlay();
      }
    };

    const onPlay = () => {
      const bounds = resolveLoopBounds();
      if (!bounds) return;
      if (video.currentTime < bounds.start - 0.05 || video.currentTime >= bounds.end - 0.015) {
        video.currentTime = bounds.start;
      }
    };

    video.addEventListener("loadedmetadata", sync);
    if (hasLoop) {
      video.addEventListener("timeupdate", checkLoop);
      video.addEventListener("ended", checkLoop);
      video.addEventListener("play", onPlay);
    }
    sync();
    const timer = readTime
      ? window.setInterval(sync, 150)
      : hasLoop
        ? window.setInterval(checkLoop, 60)
        : undefined;
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      video.removeEventListener("loadedmetadata", sync);
      if (hasLoop) {
        video.removeEventListener("timeupdate", checkLoop);
        video.removeEventListener("ended", checkLoop);
        video.removeEventListener("play", onPlay);
      }
      if (!video.paused) video.pause();
    };
  }, [autoPlay, failed, loopRange?.[0], loopRange?.[1], playbackRate, readTime, src, startTime]);

  if (failed) return poster
    ? <img className="wb-source-img" src={poster} alt={label} />
    : <span role="status">{unavailable}</span>;
  return <video ref={videoRef} className="wb-source-video" src={src} poster={poster}
    aria-label={label} muted playsInline controls={controls} autoPlay={autoPlay}
    preload="metadata" onError={() => setFailed(true)} />;
}
