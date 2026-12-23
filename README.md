# NineSixteenAI MCP

Turn wide videos into vertical Shorts, Reels and TikToks by asking your AI. Free, no account, no watermark. Your video never leaves your computer.

**Example of what you can ask your AI:**

> "Make 3 Shorts from my football video. Follow the players and put the title 'Red vs Blue' on top."

Your AI needs to know where your video is, so add the video's location to your message. [How to copy it](#try-it)

![Frames from a finished Short: the AI follows the karts, then switches to Split Screen](docs/example.jpg)

This is the same video engine as the free website **[ninesixteenai.com](https://ninesixteenai.com)**, made for AI apps that support MCP: Claude, ChatGPT and Codex, Cursor (Grok Build), Antigravity, DeepSeek Harness, Gemini CLI, VS Code and others. No AI app? [Use the website](https://ninesixteenai.com): it does the same in your browser.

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

ffmpeg is downloaded for you the first time.

## Set up

### The easy way: let your AI set it up

Works in AI apps that can run commands on your computer, like Claude Code, Codex, Cursor, Antigravity and Gemini CLI. Send this to your AI:

```
Set up this MCP for me: https://github.com/Pankaj-kalra/ninesixteenai-mcp
Read the README, run the setup check, and add it to this app.
```

Allow the commands when it asks, then restart the app.

<details><summary>Notes for AI agents</summary>

1. Don't clone this repository. The app starts the server with `npx`.
2. Check that `node --version` is 20 or newer and that Google Chrome or Microsoft Edge is installed. If something is missing, ask the user before you install it.
3. Run `npx -y github:Pankaj-kalra/ninesixteenai-mcp --setup`. The first run can take a few minutes. It ends with "Ready" and exit code 0, or says what is missing.
4. Add the server to the app you are running in, for all projects, with the matching section below. If a config file already exists, add to it and keep everything that is there.
5. Tell the user to restart the app, and that they can then ask for a Short with the full path of a video.

</details>

### Do it yourself

**1. Prepare your computer.** Run this once in a terminal and wait until it says "Ready". It downloads the video tools (about 150 MB) and checks that everything works.

```
npx -y github:Pankaj-kalra/ninesixteenai-mcp --setup
```

If npm 12 says "Refusing to fetch", run `npm config set allow-git all` first. This won't be needed once the package is on npm.

**2. Connect your AI app.** Open yours below.

<details><summary><b>Claude Desktop</b></summary>

Open Settings → Developer and click Edit Config. Add this to `claude_desktop_config.json`, save it, then quit Claude Desktop completely and open it again.

```json
{
  "mcpServers": {
    "ninesixteenai": {
      "command": "npx",
      "args": ["-y", "github:Pankaj-kalra/ninesixteenai-mcp"]
    }
  }
}
```

</details>
<details><summary><b>Claude Code</b></summary>

```
claude mcp add --scope user ninesixteenai -- npx -y github:Pankaj-kalra/ninesixteenai-mcp
```

Start Claude Code and type `/mcp` to check it.

</details>
<details><summary><b>ChatGPT desktop app and Codex</b></summary>

Add this at the end of `.codex/config.toml` in your home folder, then restart the app. The ChatGPT desktop app, the Codex CLI and the Codex extension all use this file. It does not work on the ChatGPT website.

```toml
[mcp_servers.ninesixteenai]
command = "npx"
args = ["-y", "github:Pankaj-kalra/ninesixteenai-mcp"]
startup_timeout_sec = 120
```

</details>
<details><summary><b>Cursor (now called Grok Build)</b></summary>

Add this to `.cursor/mcp.json` in your home folder (create the file if it isn't there). Then open Customize → MCPs and check that it is switched on.

```json
{
  "mcpServers": {
    "ninesixteenai": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:Pankaj-kalra/ninesixteenai-mcp"]
    }
  }
}
```

</details>
<details><summary><b>Google Antigravity</b></summary>

Open Plugins → Installed, scroll to MCP Servers and click Copy Config File Path. Open that file, add this and save it. If the server doesn't show up under MCP Servers, restart Antigravity.

```json
{
  "mcpServers": {
    "ninesixteenai": {
      "command": "npx",
      "args": ["-y", "github:Pankaj-kalra/ninesixteenai-mcp"]
    }
  }
}
```

</details>
<details><summary><b>DeepSeek Harness</b></summary>

Add this to `.dsh/cordis.patch.yml` in your home folder (create the file if it isn't there), then start DeepSeek Harness again. The normal DeepSeek chat can't use tools on your computer.

```yaml
- insert:
    - id: ninesixteenai
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: ninesixteenai
        transport: stdio
        command: npx
        args: ['-y', 'github:Pankaj-kalra/ninesixteenai-mcp']
```

</details>
<details><summary><b>Gemini CLI</b></summary>

```
gemini mcp add --scope user ninesixteenai npx -- -y github:Pankaj-kalra/ninesixteenai-mcp
```

Start Gemini CLI and type `/mcp` to check it.

</details>
<details><summary><b>VS Code (GitHub Copilot)</b></summary>

Open the Command Palette, run "MCP: Open User Configuration", add this and save the file.

```json
{
  "servers": {
    "ninesixteenai": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:Pankaj-kalra/ninesixteenai-mcp"]
    }
  }
}
```

</details>
<details><summary><b>Another app</b></summary>

Look for MCP in the app's settings. Most apps use the same format as Claude Desktop above. If it asks for single fields: the type is STDIO, the command is `npx` and the arguments are `-y github:Pankaj-kalra/ninesixteenai-mcp`. The app must run on your computer.

</details>

## Try it

First copy the location of your own video:

- **Windows:** right-click the video and choose "Copy as path"
- **Mac:** right-click the video, hold the Option key and choose "Copy ... as Pathname"

Paste it into your message and say what you want, for example:

- "Look at this video and suggest 3 good moments for Shorts."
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
