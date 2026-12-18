import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Reads `load` now and every `everyMs` after, while the page is open. `refresh` reads it again at
 * once, after the page changed something. A failed read is kept in `error`, and the next one tries
 * again.
 */
export function usePolled<T>(load: () => Promise<T>, everyMs: number) {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<Error | undefined>(undefined)
  const loader = useRef(load)
  loader.current = load

  const refresh = useCallback(async () => {
    try {
      setData(await loader.current())
      setError(undefined)
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(String(caught)))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), everyMs)
    return () => clearInterval(timer)
  }, [refresh, everyMs])

  return { data, error, refresh }
}
