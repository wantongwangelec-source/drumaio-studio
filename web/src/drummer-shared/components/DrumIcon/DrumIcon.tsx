import React from "react";

export interface DrumIconProps {
  drum: string;
  size?: number;
  className?: string;
}

/**
 * Custom-drawn 24x24 silhouette icons for each standard drum piece,
 * colored via `currentColor` (`--drum-color`).
 */
export const DrumIcon: React.FC<DrumIconProps> = ({ drum, size = 15, className = "" }) => {
  const isCymbal =
    drum === "China" ||
    drum === "Crash 1" ||
    drum === "Crash 2" ||
    drum === "Hi-Hat Open" ||
    drum === "Hi-Hat Closed" ||
    drum === "Ride";

  const renderPaths = () => {
    switch (drum) {
      case "China":
        // 3D upturned-lip China cymbal disc + inverted bell + stand
        return (
          <>
            <path d="M2.5 8.5Q4 12 12 12Q20 12 21.5 8.5" />
            <ellipse cx="12" cy="9.4" rx="7.2" ry="2.2" fill="currentColor" fillOpacity="0.22" />
            <ellipse cx="12" cy="8.7" rx="2.3" ry="1.1" fill="currentColor" fillOpacity="0.38" />
            <path d="M12 11.6V21" />
            <path d="M8.5 21H15.5" />
          </>
        );
      case "Crash 1":
        // Left-tilted 3D elliptical crash cymbal disc + domed bell + stand
        return (
          <>
            <g transform="rotate(-13 12 9.5)">
              <ellipse cx="12" cy="9.5" rx="8.8" ry="2.8" fill="currentColor" fillOpacity="0.22" />
              <ellipse cx="12" cy="8.5" rx="2.4" ry="1.2" fill="currentColor" fillOpacity="0.38" />
            </g>
            <path d="M12 11.8V21" />
            <path d="M8.5 21H15.5" />
            <path d="M5 4.8L6.6 6.4" />
          </>
        );
      case "Crash 2":
        // Right-tilted wide 3D elliptical crash cymbal disc + domed bell + stand
        return (
          <>
            <g transform="rotate(13 12 9.5)">
              <ellipse cx="12" cy="9.5" rx="9.2" ry="2.9" fill="currentColor" fillOpacity="0.22" />
              <ellipse cx="12" cy="8.5" rx="2.5" ry="1.2" fill="currentColor" fillOpacity="0.38" />
            </g>
            <path d="M12 11.8V21" />
            <path d="M8.5 21H15.5" />
            <path d="M19 4.8L17.4 6.4" />
          </>
        );
      case "Hi-Hat Open":
        // Open twin 3D elliptical hi-hat plates separated on rod + clutch cap
        return (
          <>
            <path d="M12 3.5V21" />
            <g transform="rotate(-4 12 7.6)">
              <ellipse cx="12" cy="7.6" rx="7.2" ry="2.2" fill="currentColor" fillOpacity="0.24" />
            </g>
            <ellipse cx="12" cy="13.2" rx="7.2" ry="2.2" fill="currentColor" fillOpacity="0.18" />
            <path d="M10.4 5H13.6" />
            <path d="M8.8 21H15.2" />
          </>
        );
      case "Hi-Hat Closed":
        // Closed twin 3D elliptical hi-hat plates pressed together + clutch cap
        return (
          <>
            <path d="M12 4V21" />
            <ellipse cx="12" cy="11.4" rx="7.2" ry="2.2" fill="currentColor" fillOpacity="0.16" />
            <ellipse cx="12" cy="9.4" rx="7.2" ry="2.2" fill="currentColor" fillOpacity="0.28" />
            <path d="M10.4 5.8H13.6" />
            <path d="M8.8 21H15.2" />
          </>
        );
      case "Ride":
        // Wide horizontal 3D ride cymbal disc with prominent raised bell dome
        return (
          <>
            <ellipse cx="12" cy="11" rx="9.4" ry="3.1" fill="currentColor" fillOpacity="0.22" />
            <ellipse cx="12" cy="9.2" rx="2.9" ry="1.6" fill="currentColor" fillOpacity="0.38" />
            <path d="M12 14.1V21" />
            <path d="M8.5 21H15.5" />
          </>
        );
      case "Tom 1":
        // Compact high rack tom (shallow shell)
        return (
          <>
            <ellipse cx="12" cy="8.5" rx="6" ry="2.2" />
            <path d="M6 8.5V14.5C6 15.8 8.7 16.8 12 16.8C15.3 16.8 18 15.8 18 14.5V8.5" />
            <path d="M9.5 10.7V16.4" />
            <path d="M14.5 10.7V16.4" />
          </>
        );
      case "Tom 2":
        // Medium rack tom (wider/deeper than Tom 1)
        return (
          <>
            <ellipse cx="12" cy="7.5" rx="7" ry="2.3" />
            <path d="M5 7.5V15.5C5 16.9 8.1 18 12 18C15.9 18 19 16.9 19 15.5V7.5" />
            <path d="M9 9.8V17.4" />
            <path d="M15 9.8V17.4" />
          </>
        );
      case "Snare":
        // Snare shell with crisscross strainer wires
        return (
          <>
            <ellipse cx="12" cy="7.5" rx="7.5" ry="2.2" />
            <path d="M4.5 7.5V13.5C4.5 14.8 7.9 15.8 12 15.8C16.1 15.8 19.5 14.8 19.5 13.5V7.5" />
            <path d="M7.5 10L11 15.4" />
            <path d="M16.5 10L13 15.4" />
            <path d="M12 15.8V21" />
            <path d="M9 21H15" />
          </>
        );
      case "Tom 3":
        // Floor tom on legs
        return (
          <>
            <ellipse cx="12" cy="6.8" rx="6.8" ry="2.1" />
            <path d="M5.2 6.8V15.2C5.2 16.5 8.2 17.5 12 17.5C15.8 17.5 18.8 16.5 18.8 15.2V6.8" />
            <path d="M6.8 16.8L5.2 21" />
            <path d="M17.2 16.8L18.8 21" />
          </>
        );
      case "Kick":
        // Bass drum front hoop + beater pedal + spurs
        return (
          <>
            <circle cx="12" cy="11.5" r="7.5" />
            <circle cx="12" cy="11.5" r="2.2" fill="currentColor" stroke="none" />
            <path d="M12 11.5V19" />
            <path d="M6 17L4 20.5" />
            <path d="M18 17L20 20.5" />
          </>
        );
      default:
        return (
          <>
            <ellipse cx="12" cy="8.5" rx="6.5" ry="2.2" />
            <path d="M5.5 8.5V15.5C5.5 16.8 8.4 17.8 12 17.8C15.6 17.8 18.5 16.8 18.5 15.5V8.5" />
          </>
        );
    }
  };

  return (
    <span className={`drum-grid-icon ${className}`.trim()} aria-hidden="true">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={isCymbal ? 1.65 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {renderPaths()}
      </svg>
    </span>
  );
};
