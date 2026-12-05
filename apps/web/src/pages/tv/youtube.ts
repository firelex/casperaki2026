/** The YouTube video id of a youtu.be or youtube.com address; throws naming the address when it holds none. */
export function youtubeId(url: string): string {
  const u = new URL(url);
  const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.hostname.endsWith('youtube.com') ? u.searchParams.get('v') ?? '' : '';
  if (!/^[A-Za-z0-9_-]{11}$/u.test(id)) throw new Error(`no YouTube video id in "${url}"`);
  return id;
}

/** The embedded player's address: no cookies until played (youtube-nocookie), starts at once, no other channels'
 *  videos at the end. */
export function youtubeEmbed(url: string): string {
  return `https://www.youtube-nocookie.com/embed/${youtubeId(url)}?autoplay=1&rel=0&playsinline=1`;
}
