// Market-wide sentiment. Alternative.me's Fear & Greed Index is keyless and
// CORS-open, so it can be fetched straight from the browser (unlike CMC, which
// blocks client-side calls). Returns { value, label, prev, t } or null.
export async function fetchFearGreed() {
  try {
    const res = await fetch('https://api.alternative.me/fng/?limit=2')
    const json = await res.json()
    const [today, yesterday] = json.data || []
    if (!today) return null
    return {
      value: Number(today.value),
      label: today.value_classification,
      prev: yesterday ? Number(yesterday.value) : null,
      t: Number(today.timestamp) * 1000,
    }
  } catch {
    return null
  }
}
