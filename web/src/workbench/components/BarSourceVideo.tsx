import { useEffect, useRef, useState } from "react";

export function BarSourceVideo({ src, poster, label, unavailable, startTime, readTime, playbackRate, controls, autoPlay }: {
  src: string;
  poster?: string;
  label: string;
  unavailable: string;
  startTime: number;
  readTime?: () => number | undefined;
  playbackRate: number;
  controls?: boolean;
  autoPlay?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let playPending = false;
    const sync = () => {
      if (video.readyState < 1) return;
      const live = readTime?.();
      const target = Math.min(video.duration || Infinity, Math.max(0, live ?? startTime));
      if (!video.seeking && (video.paused || Math.abs(video.currentTime - target) > 0.16)) {
        if (video.currentTime !== target) video.currentTime = target;
      }
      video.playbackRate = playbackRate;
      if (!readTime) return;
      if (live === undefined || live < 0 || target >= video.duration) {
        if (!video.paused) video.pause();
        return;
      }
      if (video.paused && !playPending) {
        playPending = true;
        void video.play().catch(() => {}).finally(() => { playPending = false; });
      }
    };
    video.addEventListener("loadedmetadata", sync);
    sync();
    const timer = readTime && window.setInterval(sync, 150);
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      video.removeEventListener("loadedmetadata", sync);
      if (!video.paused) video.pause();
    };
  }, [failed, playbackRate, readTime, src, startTime]);

  if (failed) return poster
    ? <img className="wb-source-img" src={poster} alt={label} />
    : <span role="status">{unavailable}</span>;
  return <video ref={videoRef} className="wb-source-video" src={src} poster={poster}
    aria-label={label} muted playsInline controls={controls} autoPlay={autoPlay}
    preload="metadata" onError={() => setFailed(true)} />;
}
