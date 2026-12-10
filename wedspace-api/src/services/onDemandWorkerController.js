/**
 * Event-Driven / On-Demand AI Worker Controller for Serverless / Free-Tier Hosting (Railway Free).
 * - Zero background DB polling when the queue is empty, allowing Express + MySQL to sleep cleanly.
 * - Preserves concurrency limits (`maxConcurrency`), queued-job draining, and startup recovery.
 */
function createOnDemandWorkerController({
  claimAndProcessOne,
  recoverStale = async () => 0,
  maxConcurrency = 2,
} = {}) {
  let activeCount = 0;
  let drainRequested = false;
  let stopped = false;
  let totalProcessed = 0;

  async function runOneSlot() {
    if (stopped) return;
    activeCount += 1;
    try {
      while (!stopped) {
        const didWork = await claimAndProcessOne();
        if (!didWork) break;
        totalProcessed += 1;
      }
    } finally {
      activeCount -= 1;
      if (drainRequested && !stopped && activeCount < maxConcurrency) {
        drainRequested = false;
        setImmediate(() => {
          trigger();
        });
      }
    }
  }

  function trigger() {
    if (stopped) return false;
    if (activeCount >= maxConcurrency) {
      drainRequested = true;
      return false;
    }
    while (activeCount < maxConcurrency && !stopped) {
      runOneSlot();
      // For single trigger, spawn 1 slot; extra concurrent triggers can fill up to maxConcurrency
      break;
    }
    return true;
  }

  async function startup() {
    if (stopped) return 0;
    const recovered = await recoverStale();
    trigger();
    return recovered;
  }

  function stop() {
    stopped = true;
    drainRequested = false;
  }

  function getStats() {
    return { activeCount, totalProcessed, stopped, isIdle: activeCount === 0 };
  }

  return { startup, trigger, stop, getStats };
}

module.exports = { createOnDemandWorkerController };
