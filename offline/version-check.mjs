// Version self-check (C-28): iOS home-screen web apps cache the page and
// offer no refresh button, so a deployed update may not show for a long
// time. On open, fetch version.txt with cache-busting; if it differs from
// the version baked into this page, reload once with a ?v= cache-buster.
// The session guard makes a reload loop impossible even if the server
// keeps serving the old page.
export function shouldReload(current, latest, guard, urlVersion) {
  if (!latest || latest === current) return false;
  if (guard === latest) return false; // already tried for this version
  if (urlVersion === latest) return false; // already on busted URL
  return true;
}

export async function checkForUpdate(current, env = {}) {
  const fetchFn = env.fetch || fetch;
  const storage = env.storage || sessionStorage;
  const loc = env.location || location;
  try {
    const res = await fetchFn(`version.txt?ts=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return false;
    const latest = (await res.text()).trim();
    const urlVersion = new URLSearchParams(loc.search).get('v');
    if (!shouldReload(current, latest, storage.getItem('vc-guard'), urlVersion)) return false;
    storage.setItem('vc-guard', latest);
    const params = new URLSearchParams(loc.search); // keep ?invite= etc.
    params.set('v', latest);
    loc.replace(`${loc.pathname}?${params.toString()}`);
    return true;
  } catch {
    return false; // offline etc.: stay on current version, never block use
  }
}
