// The service behind /api/event on the site (see .htaccess), run by PM2 as
// origami-player-events. It posts as the studio's Discord bot, whose token it reads
// from the bot's own .env, so that there is one copy of it.
import http from 'node:http';
import fs from 'node:fs';
import { events } from './events.mjs';

const PORT = Number(process.env.PORT || 3123);
const CHANNEL = process.env.DISCORD_CHANNEL_ID || '1588772782022594712'; // #origami-player
const BOT_ENV = process.env.DISCORD_BOT_ENV || '/home/fcc/services/discord-bot/.env';

const token = /^\s*DISCORD_BOT_TOKEN\s*=\s*["']?([^"'\s#]+)/m.exec(fs.readFileSync(BOT_ENV, 'utf8'))?.[1];
if (!token) throw new Error(`No DISCORD_BOT_TOKEN in ${BOT_ENV}`);

async function post(content) {
  const r = await fetch(`https://discord.com/api/v10/channels/${CHANNEL}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] }, flags: 4 }), // 4: no link previews
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Discord: ${r.status} ${await r.text()}`);
}

http.createServer(events({ post }))
  .listen(PORT, '127.0.0.1', () => console.log(`Origami Player events: 127.0.0.1:${PORT}`));
