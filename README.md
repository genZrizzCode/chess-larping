# Chess Larping

A browser-based chess site for local games and room-code multiplayer. It uses
Chessground for the board, chess.js for move rules, PeerJS for online
connections, and Stockfish for post-game analysis.

## LIVE DEMO:

[https://chess-larping.pages.dev/](https://chess-larping.pages.dev/)

## Run locally

Serve the project directory over HTTP (don't open `index.html` directly; the
game uses JavaScript modules and a Stockfish worker):

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Python is only needed to serve the files;
there is no build or package-install step. An internet connection is needed
for the CDN-hosted libraries, fonts, and icons, and for PeerJS online play.

## Play

- **Local:** Pass the device between players.
- **Online:** Create a room and share its code, or join using a friend's code.
  Online play and room chat use PeerJS; accounts and sign-in are not implemented.
- Choose a clock before play: untimed, 1+0, 3+2, 5+0, or 10+0.
- Make moves by dragging or clicking a piece and its destination. Online
  premoves, board flipping, board themes, and a separate board editor are
  available.
- After a game ends, select **Review with Stockfish** to analyze and step
  through the moves.

## Media effects

Media effects run in the browser. The Hikaru video for four or more moves
within one second can be disabled in the **Media effects** setting.

- The Alien Gambit audio is tied to the specified Caro-Kann line:
  `1. e4 c6 2. d4 d5 3. Nd2` (or `3. Nc3`)
  `dxe4 4. Nxe4 Nf6 5. Ng5 h6 6. Nxf7`.
  A Caro-Kann alone does not trigger it.
- The rook-sacrifice audio is available during review when the rook is
  sacrificed and later captured, provided the move is not classified as a
  blunder.
- The Bobby video plays after analysis when the winner has a move classified
  as Brilliant. That label is a heuristic based on a sound piece sacrifice and
  engine evaluation, not a dedicated Stockfish classification.
- The Magnus image appears after a checkmate win, not after a draw.

The audio and video files and `magnus.avif` should remain in the project root.

## Project files

- `index.html`, `style.css`, `game.js` — the main game.
- `editor.html`, `editor.js` — the standalone board editor.
- `vendor/stockfish/` — the local Stockfish worker and WebAssembly engine.
- `LICENSE`, `THIRD_PARTY_NOTICES.md` — project license and dependency notices.
