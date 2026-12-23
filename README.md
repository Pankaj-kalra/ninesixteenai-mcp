# NineSixteenAI MCP

Turn wide videos into vertical Shorts, Reels and TikToks by asking your AI. Free, no account, no watermark. Your video never leaves your computer.

> "Make 3 Shorts from D:\Videos\match.mp4. Follow the players and put the title 'Red vs Blue' on top."

![Frames from a finished Short: the AI follows the karts, then switches to Split Screen](docs/example.jpg)

This is the same video engine as the free website **[ninesixteenai.com](https://ninesixteenai.com)**, made for AI apps that support MCP, such as Claude Desktop, Claude Code and Cursor. No AI app? [Use the website](https://ninesixteenai.com): it does the same in your browser.

## What it can do

- **AI Auto Layout:** picks the best layout for every scene
- **AI Smart Crop:** keeps the main person or action in the frame
- **AI Split Screen:** puts two people one above the other and follows both
- **Other layouts:** blurred background, plain colour, whole picture, or different layouts in one video
- **Cutting:** exact clips, parts of 30 or 60 seconds, or a number of equal parts
- **Text:** titles in 24 fonts, "Part 1/3" labels, emojis, your logo
- **Sound:** music, a voiceover file, volume, fades, quieter music while someone talks
- **Sizes:** 9:16, 4:5 and 1:1, up to 1080 pixels wide
- **Preview:** your AI sees pictures of the result first and can fix the framing before it makes the video

It does not write captions, choose the best moments by itself, or post your videos. Your AI can look at pictures of the video and suggest clips, or you can tell it the times.

## What you need

- [Node.js](https://nodejs.org) 20 or newer
- Google Chrome or Microsoft Edge
- [Git](https://git-scm.com)

ffmpeg is downloaded for you during installation.

## Set up

**Claude Desktop, Cursor and most other apps:** add this to the app's MCP settings file, then restart the app. In Claude Desktop: Settings → Developer → Edit Config.

```json
{
  "mcpServers": {
    "ninesixteen": {
      "command": "npx",
      "args": ["-y", "github:Pankaj-kalra/ninesixteen-mcp"]
    }
  }
}
```

**Claude Code:**

```
claude mcp add ninesixteen -- npx -y github:Pankaj-kalra/ninesixteen-mcp
```

The first start downloads about 120 MB and can take a few minutes. If your app gives up waiting, run `npx -y github:Pankaj-kalra/ninesixteen-mcp` once in a terminal, wait until it stops downloading, close it with Ctrl+C, and restart the app.

## Try it

- "Look at this video and suggest 3 good moments for Shorts: /Users/me/podcast.mp4"
- "Cut this video into 60-second parts with a blurred background and 'Part 1/5' labels."
- "Make a Split Screen Short from 1:20 to 1:50. Add my logo in the corner and quiet music."

The finished files go into a `NineSixteenAI` folder next to your video. Existing files are never replaced.

## Tools

| Tool | What it does |
|---|---|
| `video_info` | Length, size, frame rate, sound |
| `view_frames` | Pictures of the original video |
| `analyze_video` | AI scan: scenes, people, suggested layouts |
| `preview_shorts` | Pictures of the finished result, nothing is saved |
| `make_shorts` | Makes the MP4 files |
| `job_status`, `cancel_job` | For longer work |

## Privacy

The video work runs in ffmpeg and a hidden Chrome or Edge window on your computer. That window is blocked from contacting the internet. The pictures from `view_frames` and `preview_shorts` go to the AI app you use, so it can see them; its own privacy rules apply to those.

## If something doesn't work

- **Chrome or Edge can't be found:** set `NINESIXTEEN_BROWSER` to the full path of the program.
- **ffmpeg can't be found:** install it from [ffmpeg.org](https://ffmpeg.org/download.html), or set `FFMPEG_PATH` to the full path of the program.
- **Anything else:** open an issue here on GitHub.

## For developers

`npm install`, `npm run bundle` (after changes in `engine/` or `page/`), `npm test`.

## License

MIT. Fonts, the AI model and other parts have their own licenses: see [THIRD_PARTY.md](THIRD_PARTY.md).

Made by [Pankaj Kalra](https://github.com/Pankaj-kalra), creator of [NineSixteenAI](https://ninesixteenai.com).
