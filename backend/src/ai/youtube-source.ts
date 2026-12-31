export interface YouTubeSourceMetadata {
  video_id: string;
  watch_url: string;
  embed_url: string;
  title: string;
  author_name: string;
  author_url: string;
  thumbnail_url: string;
  provider_name: string;
  transcript: string | null;
  transcript_language: string | null;
  transcript_status: "available" | "not_available" | "fetch_failed";
  requires_rights_confirmation: true;
}

export function parseYouTubeVideoId(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new Error("Enter a valid YouTube video URL."); }
  if (url.protocol !== "https:") throw new Error("Use a secure HTTPS YouTube link.");
  if (url.username || url.password || url.port) throw new Error("YouTube URL must not contain credentials or a custom port.");
  const host = url.hostname.toLowerCase().replace(/^www\\./, "");
  if (!["youtube.com","m.youtube.com","youtu.be","youtube-nocookie.com","www.youtube-nocookie.com"].includes(host)) {
    throw new Error("Only YouTube video URLs are supported.");
  }
  let id = "";
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] ?? "";
  else if (url.pathname === "/watch") id = url.searchParams.get("v") ?? "";
  else {
    const parts = url.pathname.split("/").filter(Boolean);
    if (["shorts","embed","live"].includes(parts[0] ?? "")) id = parts[1] ?? "";
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("The URL does not contain a valid YouTube video ID.");
  return id;
}

export async function resolveYouTubeSource(
  rawUrl: string,
  fetchImpl: typeof fetch,
  language = "en"
): Promise<YouTubeSourceMetadata> {
  const videoId = parseYouTubeVideoId(rawUrl);
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  const metadataResponse = await fetchImpl(oembedUrl, { headers: { Accept: "application/json" } });
  if (!metadataResponse.ok) throw new Error(`YouTube metadata request failed (${metadataResponse.status}).`);
  const metadata = await metadataResponse.json() as Record<string, unknown>;
  const safeText = (value: unknown, fallback: string) => typeof value === "string" ? value.slice(0, 500) : fallback;
  let transcript: string | null = null;
  let transcriptStatus: YouTubeSourceMetadata["transcript_status"] = "not_available";
  let transcriptLanguage: string | null = null;
  if (/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(language)) {
    try {
      const captionUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${encodeURIComponent(language)}&fmt=vtt`;
      const response = await fetchImpl(captionUrl, { headers: { Accept: "text/vtt,text/plain" } });
      if (response.ok) {
        const text = (await response.text()).slice(0, 1_500_000);
        if (text.includes("-->")) {
          transcript = text;
          transcriptLanguage = language;
          transcriptStatus = "available";
        }
      }
    } catch {
      transcriptStatus = "fetch_failed";
    }
  }
  return {
    video_id: videoId,
    watch_url: watchUrl,
    embed_url: `https://www.youtube-nocookie.com/embed/${videoId}`,
    title: safeText(metadata.title, "Untitled YouTube video"),
    author_name: safeText(metadata.author_name, "Unknown channel"),
    author_url: safeText(metadata.author_url, ""),
    thumbnail_url: safeText(metadata.thumbnail_url, ""),
    provider_name: safeText(metadata.provider_name, "YouTube"),
    transcript,
    transcript_language: transcriptLanguage,
    transcript_status: transcriptStatus,
    requires_rights_confirmation: true,
  };
}
