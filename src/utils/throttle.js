/**
 * Leading + trailing rate limiter with explicit .cancel() and .flush().
 * Calling .cancel() on pointerup/pointercancel prevents delayed trailing writes
 * from reviving an active laser pointer after release (TC-06).
 */
export function throttle(fn, delayMs = 40) {
  let lastCall = 0;
  let timerId = null;
  let pendingArgs = null;

  const throttled = (...args) => {
    const now = Date.now();
    const remaining = delayMs - (now - lastCall);

    if (remaining <= 0) {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      lastCall = now;
      pendingArgs = null;
      fn(...args);
    } else {
      pendingArgs = args;
      if (timerId === null) {
        timerId = setTimeout(() => {
          lastCall = Date.now();
          timerId = null;
          const argsToRun = pendingArgs;
          pendingArgs = null;
          if (argsToRun) {
            fn(...argsToRun);
          }
        }, remaining);
      }
    }
  };

  throttled.cancel = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    pendingArgs = null;
  };

  throttled.flush = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (pendingArgs) {
      const argsToRun = pendingArgs;
      pendingArgs = null;
      lastCall = Date.now();
      fn(...argsToRun);
    }
  };

  return throttled;
}
