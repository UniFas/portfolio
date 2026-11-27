/* ------------------------------------------------------------------
   /api/youtube-stats: Vercel serverless function.

   Returns your public YouTube channel numbers so the CV page can show a
   live subscriber count. The key stays on the server.

   Only ONE Environment Variable is needed in Vercel (Project > Settings):
     YOUTUBE_API_KEY      an API key with "YouTube Data API v3" enabled

   Optional:
     YOUTUBE_CHANNEL_ID   channel ID (UC...). If set it is used instead of the handle.
     YOUTUBE_HANDLE       defaults to @unifasdev3d

   If the key is missing, or YouTube hides the count, this answers with an
   error and the page simply keeps the number typed in the HTML (or hides the card).
   Visitors cannot choose a channel: it is fixed on the server.
------------------------------------------------------------------- */

async function handler(req, res) {
  const key = process.env.YOUTUBE_API_KEY;
  const id = process.env.YOUTUBE_CHANNEL_ID;
  const handle = process.env.YOUTUBE_HANDLE || "@unifasdev3d";
  if (!key) {
    res.setHeader("Cache-Control", "public, s-maxage=60");
    return res.status(503).json({ error: "not_configured" });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const who = id ? "id=" + encodeURIComponent(id) : "forHandle=" + encodeURIComponent(handle);
    const url = "https://www.googleapis.com/youtube/v3/channels?part=statistics&" + who +
      "&key=" + encodeURIComponent(key);
    const upstream = await fetch(url, { signal: controller.signal });
    if (!upstream.ok) throw new Error("upstream " + upstream.status);

    const data = await upstream.json();
    const stats = data && data.items && data.items[0] && data.items[0].statistics;
    if (!stats || stats.hiddenSubscriberCount) throw new Error("no public subscriber count");

    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).json({
      source: "youtube",
      fetchedAt: new Date().toISOString(),
      subscribers: parseInt(stats.subscriberCount, 10) || 0,
      views: parseInt(stats.viewCount, 10) || 0,
      videos: parseInt(stats.videoCount, 10) || 0
    });
  } catch (err) {
    res.setHeader("Cache-Control", "public, s-maxage=60");
    return res.status(502).json({ error: "stats_unavailable" });
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = handler;
