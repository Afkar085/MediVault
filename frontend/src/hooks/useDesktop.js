import { useEffect, useState } from 'react';

// A window wide enough for a sidebar, used with a mouse or trackpad. A tablet
// is a coarse pointer whatever its width, so an iPad on its side keeps the
// touch layout. "none" covers remote desktops that report no pointer at all.
const DESKTOP = '(min-width: 960px) and (pointer: fine), (min-width: 960px) and (pointer: none)';

const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP) : null);

/** True on a laptop or desktop, and follows the window as it is resized. */
export default function useDesktop() {
  const [desktop, setDesktop] = useState(() => !!query()?.matches);
  useEffect(() => {
    const mq = query();
    if (!mq) return undefined;
    const onChange = () => setDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return desktop;
}
