// Small compatibility shim: only optional public extension points are read.
// No dependency on removed internal exports such as agentCarrier.

export function resolveWebServer(ctx) {
  try {
    if (ctx && typeof ctx.get === 'function') {
      const service = ctx.get('webServer')
      if (service) return service
    }
  } catch {
    // optional service unavailable
  }
  try {
    return ctx?.webServer ?? null
  } catch {
    return null
  }
}

/** Run cleanup exactly once, using cordis effect when available. */
export function bindCleanup(ctx, cleanup) {
  let active = true
  const once = () => {
    if (!active) return
    active = false
    try {
      cleanup()
    } catch {
      // cleanup must never break dispose
    }
  }
  try {
    if (ctx && typeof ctx.effect === 'function') {
      ctx.effect(() => once)
      return once
    }
    if (ctx && typeof ctx.on === 'function') {
      const off = ctx.on('dispose', once)
      return () => {
        try {
          if (typeof off === 'function') off()
        } catch {
          // ignore
        }
        once()
      }
    }
  } catch {
    // fall through to a manual disposer
  }
  return once
}
