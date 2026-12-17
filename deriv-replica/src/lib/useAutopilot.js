import { useCallback, useEffect, useRef, useState } from 'react';
import { Autopilot } from './autopilot.js';

// Owns one Autopilot controller for the lifetime of the desk. The controller
// subscribes to the terminal's tick/state events itself, so the React tree only
// receives its snapshot and the arm/disarm controls.
export function useAutopilot({ terminal }) {
  const engineRef = useRef(null);
  const [snap, setSnap] = useState(null);

  if (!engineRef.current) engineRef.current = new Autopilot({ terminal });

  useEffect(() => {
    const engine = engineRef.current;
    const onState = s => setSnap(s);
    engine.on('state', onState);
    engine.attach();
    setSnap(engine.snapshot());
    return () => {
      engine.off('state', onState);
      engine.detach();
    };
  }, [terminal]);

  const arm = useCallback(opts => engineRef.current.arm(opts), []);
  const disarm = useCallback(reason => engineRef.current.disarm(reason), []);
  const resetLearning = useCallback(() => engineRef.current.resetLearning(), []);
  const setConfig = useCallback(patch => engineRef.current.setConfig(patch), []);

  return { autopilot: engineRef.current, snap, arm, disarm, resetLearning, setConfig };
}
