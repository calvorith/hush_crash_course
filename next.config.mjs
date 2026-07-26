/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverActions: {
      bodySizeLimit: '1mb',
    },
    /*
      Disable the client-side Router Cache.

      By default Next holds the rendered payload of a visited route in the
      browser for 30s and replays it on the next soft navigation. `dynamic =
      'force-dynamic'` does not affect this — it governs server rendering only.

      That caused the admin dashboard to show a stale product list (often an
      empty one) when tabbing back to it, until a hard reload. Every page here
      renders live subscription, grant and product state, so there is no page
      where showing a 30-second-old view is preferable to fetching again.
    */
    staleTimes: {
      dynamic: 0,
      static: 0,
    },
  },
};

export default nextConfig;
