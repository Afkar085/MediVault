import { FILLED, PATHS } from './iconPaths';

// Icons are always decorative here: the control carries its own label, so they
// are hidden from assistive technology.
export default function Icon({ name, size = 20, style, fill = false }) {
  return (
    <svg className="icon" aria-hidden="true" focusable="false" viewBox="0 -960 960 960"
      width={size} height={size} fill="currentColor" style={style}>
      <path d={(fill && FILLED[name]) || PATHS[name]} />
    </svg>
  );
}
