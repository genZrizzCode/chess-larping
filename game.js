// Copyright (C) 2026 shuputush.
// Modified 2026-12-20. Licensed under the GNU GPL-3.0-or-later.
import { Chessground } from "https://cdn.jsdelivr.net/npm/@lichess-org/chessground@10.5.0/+esm";

const Chess = window.Chess;
const Peer = window.Peer;
const PROMOTION_GLYPHS = {
  w: { q: "♕", r: "♖", b: "♗", n: "♘" },
  b: { q: "♛", r: "♜", b: "♝", n: "♞" }
};

    (() => {
      if (typeof Chess === "undefined") {
        document.getElementById("gameStatus").textContent = "Chess engine failed to load. Check your connection and refresh.";
        document.getElementById("statusIndicator").className = "status-indicator warning";
        return;
      }

      let game = new Chess();
      let initialFen = "start";
      try {
        const editorFen = localStorage.getItem("chess-larping-editor-fen");
        if (editorFen) {
          const editedGame = new Chess();
          if (editedGame.load(editorFen)) {
            game = editedGame;
            initialFen = editedGame.fen();
            localStorage.removeItem("chess-larping-editor-fen");
          }
        }
      } catch (error) {
        console.warn("The saved editor position could not be loaded:", error);
      }
      let flipped = false;
      let online = false;
      let role = "local";
      let peer = null;
      let connection = null;
      let toastTimer = null;
      let ground = null;
      let reviewMode = false;
      let reviewPly = 0;
      let analysisWorker = null;
      let analysisRunning = false;
      let analysisMoves = [];
      let analysisScores = [];
      let moveReviews = [];
      let analysisPosition = 0;
      let latestEngineScore = null;
      let moveTimes = [];
      let clockRemaining = { w: 0, b: 0 };
      let clockBaseMs = 0;
      let clockIncrementMs = 0;
      let clockStartedAt = null;
      let clockWinner = null;
      let clockInterval = null;
      let fastSequencePlayed = false;
      let lastReviewEffectPly = -1;
      let mateCelebrationDismissed = false;
      const effectAudios = new Map();

      const $ = (id) => document.getElementById(id);
      const boardEl = $("board");
      const boardThemes = {
        moss: { light: "#d7ddc9", dark: "#75866a" },
        ocean: { light: "#d6e5e8", dark: "#54808a" },
        violet: { light: "#e5d9ef", dark: "#806b9b" },
        wood: { light: "#ead4a6", dark: "#9a6b45" }
      };

      function turnName(color = game.turn()) { return color === "w" ? "White" : "Black"; }
      function turnColor(position = game) { return position.turn() === "w" ? "white" : "black"; }
      function localColor() { return role === "host" ? "w" : role === "guest" ? "b" : null; }
      function isGameOver() { return game.game_over() || clockWinner !== null; }

      function configureClock() {
        const [base, increment] = $("timeControl").value.split("+").map(Number);
        clockBaseMs = base || 0;
        clockIncrementMs = increment || 0;
        clockRemaining = { w: clockBaseMs, b: clockBaseMs };
        clockWinner = null;
        clockStartedAt = clockBaseMs ? Date.now() : null;
      }

      function pauseClock() {
        if (clockStartedAt) clockRemaining[game.turn()] = remainingTime(game.turn());
        clockStartedAt = null;
      }

      function startClockTurn() {
        if (clockBaseMs && !clockStartedAt && !isGameOver()) clockStartedAt = Date.now();
      }

      function remainingTime(color) {
        const elapsed = clockStartedAt && game.turn() === color && !isGameOver()
          ? Date.now() - clockStartedAt
          : 0;
        return Math.max(0, clockRemaining[color] - elapsed);
      }

      function formatClock(milliseconds) {
        const totalSeconds = Math.ceil(milliseconds / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes}:${String(seconds).padStart(2, "0")}`;
      }

      function clockState() {
        return {
          baseMs: clockBaseMs,
          incrementMs: clockIncrementMs,
          remaining: { w: remainingTime("w"), b: remainingTime("b") },
          activeColor: clockStartedAt && !isGameOver() ? game.turn() : null,
          startedAt: clockStartedAt,
          winner: clockWinner
        };
      }

      function applyClockState(state) {
        if (!state || typeof state !== "object" || !state.remaining) return;
        clockBaseMs = Number(state.baseMs) || 0;
        clockIncrementMs = Number(state.incrementMs) || 0;
        clockRemaining = {
          w: Math.max(0, Number(state.remaining.w) || 0),
          b: Math.max(0, Number(state.remaining.b) || 0)
        };
        clockWinner = state.winner === "w" || state.winner === "b" ? state.winner : null;
        clockStartedAt = state.activeColor === game.turn() && Number.isFinite(state.startedAt)
          ? Date.now()
          : state.activeColor === game.turn() ? Date.now() : null;
        const controlValue = `${clockBaseMs}+${clockIncrementMs}`;
        if ([...$("timeControl").options].some((option) => option.value === controlValue)) {
          $("timeControl").value = controlValue;
        }
      }

      function advanceClockAfterMove(mover) {
        if (!clockBaseMs || clockWinner) return true;
        const elapsed = clockStartedAt ? Date.now() - clockStartedAt : 0;
        clockRemaining[mover] = Math.max(0, clockRemaining[mover] - elapsed);
        if (clockRemaining[mover] <= 0) {
          clockWinner = mover === "w" ? "b" : "w";
          clockStartedAt = null;
          return false;
        }
        clockRemaining[mover] += clockIncrementMs;
        clockStartedAt = Date.now();
        return true;
      }

      function handleClockTick() {
        if (!clockBaseMs || !clockStartedAt || isGameOver()) {
          updateClockDisplay();
          return;
        }
        if (remainingTime(game.turn()) <= 0) {
          clockRemaining[game.turn()] = 0;
          clockWinner = game.turn() === "w" ? "b" : "w";
          clockStartedAt = null;
          updateGameInfo();
          if (online && connection && connection.open) {
            connection.send({ type: "clock", clock: clockState() });
          }
          return;
        }
        updateClockDisplay();
      }

      function updateClockDisplay() {
        const blackTop = !flipped;
        const topColor = blackTop ? "b" : "w";
        const bottomColor = blackTop ? "w" : "b";
        $("topClock").textContent = clockBaseMs ? formatClock(remainingTime(topColor)) : "—";
        $("bottomClock").textContent = clockBaseMs ? formatClock(remainingTime(bottomColor)) : "—";
      }

      function playAudio(filename) {
        let audio = effectAudios.get(filename);
        if (!audio) {
          audio = new Audio(new URL(encodeURIComponent(filename), import.meta.url).href);
          effectAudios.set(filename, audio);
        }
        audio.currentTime = 0;
        audio.play().catch((error) => {
          console.warn(`Couldn't play ${filename}:`, error);
          showToast("Audio playback was blocked by the browser.");
        });
      }

      function showVideo(filename) {
        const video = $("effectVideo");
        video.pause();
        video.src = new URL(filename, import.meta.url).href;
        $("videoBackdrop").hidden = false;
        video.load();
        video.play().catch((error) => {
          console.warn(`Couldn't autoplay ${filename}:`, error);
          showToast("Tap the video to start playback.");
        });
      }

      function closeVideo() {
        const video = $("effectVideo");
        video.pause();
        video.removeAttribute("src");
        video.load();
        $("videoBackdrop").hidden = true;
      }

      function isAlienGambitThrough(ply) {
        if (ply !== 11) return false;
        const sans = game.history();
        const start = ["e4", "c6", "d4", "d5"];
        const finish = ["dxe4", "Nxe4", "Nf6", "Ng5", "h6", "Nxf7"];
        return start.every((san, index) => sans[index] === san)
          && ["Nd2", "Nc3"].includes(sans[4])
          && finish.every((san, index) => sans[index + 5] === san);
      }

      function isFastSequenceEndPly(ply) {
        const end = ply - 1;
        return end >= 3
          && moveTimes[end] - moveTimes[end - 3] <= 1000
          && moveTimes[end] >= moveTimes[end - 3];
      }

      function maybePlayRapidSequence(ply) {
        if (!$("rapidSequenceEffect").checked) return;
        if (isFastSequenceEndPly(ply) && !fastSequencePlayed) {
          fastSequencePlayed = true;
          showVideo("hikaru.mp4");
        } else if (moveTimes.length >= 4
          && moveTimes.at(-1) - moveTimes.at(-4) > 1000) {
          fastSequencePlayed = false;
        }
      }

      function triggerReviewEffects() {
        if (!reviewMode || !moveReviews.length || reviewPly === lastReviewEffectPly) return;
        lastReviewEffectPly = reviewPly;
        if (isAlienGambitThrough(reviewPly)) playAudio("alien gambit witty alien.mp3");
        const rookSacrifice = moveReviews.some((review) =>
          review.rookSacrifice && review.label !== "Blunder" && review.ply === reviewPly
        );
        if (rookSacrifice) playAudio("He sacrifices the roooooooook Gotham chess#chess.mp3");
        if (isFastSequenceEndPly(reviewPly) && $("rapidSequenceEffect").checked) {
          showVideo("hikaru.mp4");
        }
      }

      function getDestinations(position = game) {
        const destinations = new Map();
        position.moves({ verbose: true }).forEach(({ from, to }) => {
          const squares = destinations.get(from) || [];
          if (!squares.includes(to)) squares.push(to);
          destinations.set(from, squares);
        });
        return destinations;
      }

      function positionAtPly(ply) {
        const position = initialFen === "start" ? new Chess() : new Chess(initialFen);
        game.history({ verbose: true }).slice(0, ply).forEach(({ from, to, promotion }) => {
          position.move({ from, to, promotion });
        });
        return position;
      }

      function renderBoard() {
        const displayGame = reviewMode ? positionAtPly(reviewPly) : game;
        const history = displayGame.history({ verbose: true });
        const lastMove = history[history.length - 1];
        const color = turnColor(displayGame);
        const canPlayNow = reviewMode || isGameOver()
          ? undefined
          : online
            ? localColor() === "w" ? "white" : "black"
            : canMove() ? color : undefined;
        const config = {
          fen: displayGame.fen(),
          orientation: flipped ? "black" : "white",
          turnColor: color,
          check: displayGame.in_check() ? color : false,
          lastMove: lastMove ? [lastMove.from, lastMove.to] : undefined,
          highlight: { lastMove: true, check: true },
          coordinates: true,
          autoCastle: true,
          animation: { enabled: true, duration: 180 },
          movable: {
            free: false,
            color: canPlayNow,
            dests: getDestinations(displayGame),
            showDests: true,
            events: { after: onGroundMove }
          },
          premovable: {
            enabled: online && !isGameOver() && !reviewMode,
            showDests: true
          }
        };
        if (ground) {
          ground.set(config);
          if (online && canMove() && !reviewMode) ground.playPremove();
        } else {
          ground = Chessground(boardEl, config);
        }
        updateGameInfo();
        triggerReviewEffects();
      }

      function onGroundMove(from, to) {
        if (!canMove()) {
          renderBoard();
          return;
        }
        const choices = game.moves({ square: from, verbose: true }).filter((move) => move.to === to);
        if (!choices.length) {
          renderBoard();
          return;
        }
        if (choices.some((move) => move.flags.includes("p"))) {
          ground.selectSquare(null);
          renderBoard();
          showPromotion(from, to);
          return;
        }
        playMove(from, to);
      }

      function updateGameInfo() {
        const moves = game.history({ verbose: true });
        const checked = game.in_check();
        const over = isGameOver();
        let message = `${turnName()} to move`;
        let indicator = "your-turn";
        if (reviewMode) {
          message = `Game review · ${reviewPly} of ${moves.length} plies`;
          indicator = "warning";
        } else if (clockWinner) {
          message = `${turnName(clockWinner)} wins on time`;
          indicator = "check";
        } else if (checked && game.in_checkmate()) {
          message = `${turnName(game.turn() === "w" ? "b" : "w")} wins by checkmate`;
          indicator = "check";
        } else if (game.in_stalemate()) {
          message = "Draw by stalemate";
          indicator = "warning";
        } else if (game.in_threefold_repetition()) {
          message = "Draw by repetition";
          indicator = "warning";
        } else if (game.insufficient_material()) {
          message = "Draw — insufficient material";
          indicator = "warning";
        } else if (game.in_draw()) {
          message = "Draw";
          indicator = "warning";
        } else if (checked) {
          message = `${turnName()} is in check`;
          indicator = "check";
        } else if (online && !over && ((role === "host" && game.turn() === "b") || (role === "guest" && game.turn() === "w"))) {
          message = "Waiting for opponent";
          indicator = "warning";
        }
        $("gameStatus").textContent = message;
        $("statusIndicator").className = `status-indicator ${indicator}`;
        $("moveCount").textContent = `${moves.length} ${moves.length === 1 ? "PLY" : "PLIES"}`;
        $("headerStatus").textContent = online ? (connection && connection.open ? "Connected match" : "Online match") : "Ready for a match";

        const blackTop = !flipped;
        const topColor = blackTop ? "b" : "w";
        const bottomColor = blackTop ? "w" : "b";
        updatePlayerSlot("top", topColor);
        updatePlayerSlot("bottom", bottomColor);
        $("topClock").classList.toggle("active", !!clockStartedAt && game.turn() === (blackTop ? "b" : "w") && !over);
        $("bottomClock").classList.toggle("active", !!clockStartedAt && game.turn() === (blackTop ? "w" : "b") && !over);
        updateClockDisplay();
        $("chatCard").hidden = !online;
        updateBoardOutcome();
        updateChatControls();
        updateAnalysisPanel();

        const moveList = $("moveList");
        if (!moves.length) {
          moveList.innerHTML = '<div class="empty-moves">Your opening move is waiting.</div>';
        } else {
          moveList.innerHTML = "";
          const currentPly = reviewMode ? reviewPly - 1 : moves.length - 1;
          for (let i = 0; i < moves.length; i += 2) {
            const number = document.createElement("span");
            number.className = "move-number";
            number.textContent = `${Math.floor(i / 2) + 1}.`;
            moveList.appendChild(number);
            [moves[i], moves[i + 1]].forEach((move, offset) => {
              const cell = document.createElement("span");
              cell.className = "move-cell";
              if (move && i + offset === currentPly) cell.classList.add("latest");
              cell.textContent = move ? move.san : "";
              moveList.appendChild(cell);
            });
          }
          moveList.scrollTop = moveList.scrollHeight;
        }
      }

      function updatePlayerSlot(slot, color) {
        const isLocalPlayer = online && localColor() === color;
        const name = isLocalPlayer ? "You" : online ? "Opponent" : color === "w" ? "Player 1" : "Player 2";
        $(`${slot}Name`).textContent = name;
        $(`${slot}Caption`).textContent = color === "w" ? "White" : "Black";
        const avatar = $(`${slot}Avatar`);
        avatar.className = `avatar ${color === "w" ? "white" : ""}`;
        avatar.innerHTML = '<i class="fa-solid fa-user"></i>';
      }

      function updateBoardOutcome() {
        $("boardLabel").textContent = reviewMode ? "GAME REVIEW" : "CHESS LARPING";
        const winner = game.in_checkmate() ? (game.turn() === "w" ? "b" : "w") : null;
        const localWon = !online || localColor() === winner;
        const shouldCelebrate = !reviewMode && !!winner && localWon && !mateCelebrationDismissed;
        $("mateCelebration").hidden = !shouldCelebrate;
      }

      function updateAnalysisPanel() {
        const moves = game.history({ verbose: true });
        const over = isGameOver();
        const winnerColor = game.in_checkmate() ? (game.turn() === "w" ? "b" : "w") : clockWinner;
        const winner = winnerColor ? turnName(winnerColor) : null;
        const result = winner
          ? `${winner} won ${clockWinner ? "on time" : "by checkmate"}`
          : over ? "The game ended in a draw" : "";
        $("analyzeGame").disabled = !over || analysisRunning;
        $("analyzeGame").textContent = analysisRunning ? "Analyzing…" : moveReviews.length ? "Review again" : "Review with Stockfish";
        $("analysisState").textContent = analysisRunning ? "ANALYZING" : moveReviews.length ? "READY" : over ? "GAME OVER" : "IN PROGRESS";
        if (analysisRunning) {
          $("analysisSummary").textContent = `Stockfish is reviewing ${analysisPosition} of ${moves.length + 1} positions.`;
        } else if (moveReviews.length) {
          const blunders = moveReviews.filter((move) => move.label === "Blunder").length;
          const mistakes = moveReviews.filter((move) => move.label === "Mistake").length;
          const inaccuracies = moveReviews.filter((move) => move.label === "Inaccuracy").length;
          const brilliants = moveReviews.filter((move) => move.label === "Brilliant").length;
          $("analysisSummary").textContent = `${result}. ${moves.length} plies · ${brilliants} brilliant · ${blunders} blunders · ${mistakes} mistakes · ${inaccuracies} inaccuracies.`;
        } else {
          $("analysisSummary").textContent = over
            ? `${result}. Analyze the completed game locally with Stockfish.`
            : "Finish a game to review the moves with Stockfish.";
        }
        $("reviewControls").hidden = !reviewMode;
        if (reviewMode) updateReviewDetail();
        $("analysisProgress").hidden = !analysisRunning;
        if (analysisRunning) {
          $("analysisProgress").textContent = `Position ${Math.min(analysisPosition + 1, moves.length + 1)} / ${moves.length + 1}`;
        }
      }

      function updateReviewDetail() {
        const total = game.history().length;
        $("reviewPrevious").disabled = reviewPly <= 0;
        $("reviewNext").disabled = reviewPly >= total;
        if (!reviewPly) {
          $("reviewDetail").textContent = "Starting position";
          return;
        }
        const review = moveReviews[reviewPly - 1];
        $("reviewDetail").textContent = review
          ? `${review.san} · ${review.label}${review.swing ? ` · ${review.swing} pawn swing` : ""}`
          : `${game.history({ verbose: true })[reviewPly - 1].san} · Analysis unavailable`;
      }

      function setBoardTheme() {
        const theme = $("boardTheme").value;
        $("customColors").hidden = theme !== "custom";
        const colors = theme === "custom"
          ? { light: $("lightSquareColor").value, dark: $("darkSquareColor").value }
          : boardThemes[theme];
        boardEl.style.setProperty("--light-square", colors.light);
        boardEl.style.setProperty("--dark-square", colors.dark);
      }

      function startAnalysis() {
        if (!isGameOver() || analysisRunning) return;
        stopAnalysis();
        reviewMode = false;
        moveReviews = [];
        analysisMoves = game.history({ verbose: true });
        analysisScores = new Array(analysisMoves.length + 1);
        analysisPosition = 0;
        latestEngineScore = null;
        analysisRunning = true;
        try {
          analysisWorker = new Worker(new URL("./vendor/stockfish/stockfish-17.1-lite-single-03e3232.js", import.meta.url));
          analysisWorker.onmessage = (event) => handleEngineMessage(String(event.data));
          analysisWorker.onerror = (error) => {
            console.error("Stockfish worker failed:", error);
            failAnalysis("Stockfish failed to load. Serve the project over HTTP and check the vendor files.");
          };
          analysisWorker.postMessage("uci");
          updateGameInfo();
        } catch (error) {
          console.error("Could not start Stockfish:", error);
          failAnalysis("Stockfish could not start in this browser.");
        }
      }

      function handleEngineMessage(line) {
        if (line === "uciok") {
          analysisWorker.postMessage("isready");
        } else if (line === "readyok") {
          analysisWorker.postMessage("ucinewgame");
          sendAnalysisPosition();
        } else if (line.startsWith("info ")) {
          const score = line.match(/\bscore (cp|mate) (-?\d+)/);
          if (score) {
            const value = Number(score[2]);
            const sideToMove = positionAtPly(analysisPosition).turn();
            const perspective = sideToMove === "w" ? 1 : -1;
            latestEngineScore = score[1] === "mate"
              ? perspective * Math.sign(value) * (10000 - Math.min(Math.abs(value), 9999))
              : perspective * value;
          }
        } else if (line.startsWith("bestmove ")) {
          analysisScores[analysisPosition] = latestEngineScore || 0;
          analysisPosition += 1;
          updateGameInfo();
          sendAnalysisPosition();
        }
      }

      function sendAnalysisPosition() {
        if (!analysisWorker || !analysisRunning) return;
        if (analysisPosition >= analysisScores.length) {
          finishAnalysis();
          return;
        }
        latestEngineScore = null;
        analysisWorker.postMessage(`position fen ${positionAtPly(analysisPosition).fen()}`);
        analysisWorker.postMessage("go depth 10");
      }

      function getRookSacrificePlies(moves) {
        const sacrificePlies = new Set();
        moves.forEach((move, index) => {
          if (move.piece !== "r") return;
          let square = move.to;
          let lastRookMove = index;
          for (let nextIndex = index + 1; nextIndex < moves.length; nextIndex += 1) {
            const nextMove = moves[nextIndex];
            const sameSide = (index % 2) === (nextIndex % 2);
            if (sameSide && nextMove.piece === "r" && nextMove.from === square) {
              square = nextMove.to;
              lastRookMove = nextIndex;
            } else if (!sameSide && nextMove.to === square && nextMove.captured === "r") {
              sacrificePlies.add(lastRookMove + 1);
              break;
            }
          }
        });
        return sacrificePlies;
      }

      function finishAnalysis() {
        const rookSacrificePlies = getRookSacrificePlies(analysisMoves);
        moveReviews = analysisMoves.map((move, index) => {
          const mover = index % 2 === 0 ? "w" : "b";
          const whiteLoss = analysisScores[index] - analysisScores[index + 1];
          const loss = mover === "w" ? whiteLoss : -whiteLoss;
          const centipawns = Math.max(0, loss);
          const reply = analysisMoves[index + 1];
          const sacrifice = move.piece !== "p" && reply
            && reply.to === move.to
            && reply.captured === move.piece;
          const label = centipawns >= 250 ? "Blunder"
            : centipawns >= 120 ? "Mistake"
              : centipawns >= 50 ? "Inaccuracy"
                : sacrifice && centipawns <= 30 ? "Brilliant" : "Good";
          return {
            san: move.san,
            label,
            swing: centipawns >= 50 ? (centipawns / 100).toFixed(1) : "",
            ply: index + 1,
            rookSacrifice: rookSacrificePlies.has(index + 1)
          };
        });
        analysisRunning = false;
        if (analysisWorker) analysisWorker.terminate();
        analysisWorker = null;
        reviewMode = true;
        reviewPly = 0;
        lastReviewEffectPly = -1;
        renderBoard();
        const winnerColor = game.in_checkmate() ? (game.turn() === "w" ? "b" : "w") : clockWinner;
        const winnerBrilliant = winnerColor && moveReviews.some((review, index) =>
          review.label === "Brilliant" && (index % 2 === 0 ? "w" : "b") === winnerColor
        );
        if (winnerBrilliant && (!online || winnerColor === localColor())) showVideo("bobby.mp4");
        showToast("Stockfish review is ready.");
      }

      function failAnalysis(message) {
        analysisRunning = false;
        if (analysisWorker) analysisWorker.terminate();
        analysisWorker = null;
        updateGameInfo();
        showToast(message);
      }

      function stopAnalysis() {
        if (analysisWorker) analysisWorker.terminate();
        analysisWorker = null;
        analysisRunning = false;
      }

      function canMove() {
        if (isGameOver()) return false;
        if (!online) return true;
        return (role === "host" && game.turn() === "w") || (role === "guest" && game.turn() === "b");
      }

      function showPromotion(from, to) {
        const color = game.turn();
        const options = $("promotionOptions");
        options.innerHTML = "";
        ["q", "r", "b", "n"].forEach((type) => {
          const button = document.createElement("button");
          button.className = "promotion-choice";
          button.type = "button";
          button.setAttribute("aria-label", `Promote to ${({ q: "queen", r: "rook", b: "bishop", n: "knight" })[type]}`);
          button.textContent = PROMOTION_GLYPHS[color][type];
          button.addEventListener("click", () => {
            $("promotionModal").hidden = true;
            playMove(from, to, type);
          }, { once: true });
          options.appendChild(button);
        });
        $("promotionModal").hidden = false;
      }

      function playMove(from, to, promotion = "q") {
        if (online && role === "guest") {
          if (connection && connection.open) connection.send({ type: "move", from, to, promotion });
          else showToast("You are not connected to your opponent.");
          renderBoard();
          return;
        }
        const previousPly = game.history().length;
        const move = game.move({ from, to, promotion });
        if (!move) {
          renderBoard();
          return;
        }
        completeLiveMove(online && role === "host", previousPly);
      }

      function completeLiveMove(broadcast, previousPly = game.history().length - 1, syncState = null) {
        const currentPly = game.history().length;
        if (syncState) {
          if (Array.isArray(syncState.moveTimes) && syncState.moveTimes.length === currentPly) {
            moveTimes = syncState.moveTimes.map((value) => Number(value) || 0);
          }
          applyClockState(syncState.clock);
          for (let ply = previousPly; ply < currentPly; ply += 1) {
            if (previousPly > 0) maybePlayLiveMoveEffects(ply + 1);
          }
        } else {
          const mover = game.turn() === "w" ? "b" : "w";
          if (!advanceClockAfterMove(mover)) {
            game.undo();
            renderBoard();
            if (broadcast && connection && connection.open) {
              connection.send({ type: "clock", clock: clockState() });
            }
            return;
          }
          for (let ply = moveTimes.length; ply < currentPly; ply += 1) {
            moveTimes.push(Date.now());
            if (ply > 0) maybePlayLiveMoveEffects(ply + 1);
          }
        }
        renderBoard();
        if (broadcast && connection && connection.open) sendPosition();
      }

      function maybePlayLiveMoveEffects(ply) {
        if (isAlienGambitThrough(ply)) playAudio("alien gambit witty alien.mp3");
        maybePlayRapidSequence(ply);
      }

      function sendPosition() {
        connection.send({
          type: "position",
          moves: game.history({ verbose: true }).map(({ from, to, promotion }) => ({ from, to, promotion })),
          moveTimes,
          clock: clockState()
        });
      }

      function applyPosition(moves, syncState = null) {
        const previousPly = game.history().length;
        if (moves.length < previousPly) {
          stopAnalysis();
          initialFen = "start";
          moveReviews = [];
          analysisMoves = [];
          analysisScores = [];
          reviewMode = false;
          moveTimes = [];
          fastSequencePlayed = false;
          lastReviewEffectPly = -1;
        }
        const updatedGame = new Chess();
        try {
          moves.forEach((move) => {
            if (!updatedGame.move(move)) throw new Error("Invalid move in shared game state");
          });
        } catch (error) {
          showToast("Couldn't sync the game. Please reconnect.");
          return;
        }
        game = updatedGame;
        completeLiveMove(false, previousPly, syncState || {});
      }

      function attachConnection(conn, isHost) {
        connection = conn;
        connection.on("open", () => {
          online = true;
          role = isHost ? "host" : "guest";
          $("roomBox").hidden = false;
          $("roomStatus").textContent = isHost ? "Friend connected — you're White." : "Connected — you're Black.";
          $("roomStatus").classList.add("connected");
          $("roomStatus").classList.remove("warning");
          if (isHost) {
            startClockTurn();
            sendPosition();
          }
          else showToast("Connected! You're playing Black.");
          renderBoard();
        });
        connection.on("data", (data) => {
          if (!data || typeof data !== "object") return;
          if (data.type === "chat") {
            receiveChatMessage(data.text);
            return;
          }
          if (isHost && data.type === "move" && game.turn() === "b" && !isGameOver()) {
            try {
              const move = game.move({ from: data.from, to: data.to, promotion: data.promotion || "q" });
              if (!move) {
                showToast("That move isn't legal.");
                return;
              }
              completeLiveMove(true);
            } catch (error) {
              showToast("That move isn't legal.");
            }
          } else if (!isHost && data.type === "position" && Array.isArray(data.moves)) {
            applyPosition(data.moves, data);
          } else if (data.type === "clock" && data.clock) {
            applyClockState(data.clock);
            renderBoard();
          }
        });
        connection.on("close", () => {
          online = false;
          connection = null;
          $("roomStatus").textContent = "Opponent disconnected. Rejoin to keep playing.";
          $("roomStatus").classList.remove("connected");
          $("roomStatus").classList.add("warning");
          renderBoard();
        });
        connection.on("error", () => {
          showToast("Connection interrupted. Check your internet and try again.");
        });
      }

      function closePeer() {
        if (connection) {
          connection.close();
          connection = null;
        }
        if (peer) {
          peer.destroy();
          peer = null;
        }
        online = false;
        role = "local";
        clearChat();
      }

      function resetGame() {
        if (online && role === "guest") {
          showToast("Only the room creator can start a new online game.");
          return;
        }
        stopAnalysis();
        game = new Chess();
        initialFen = "start";
        reviewMode = false;
        reviewPly = 0;
        moveTimes = [];
        analysisMoves = [];
        analysisScores = [];
        moveReviews = [];
        analysisPosition = 0;
        fastSequencePlayed = false;
        lastReviewEffectPly = -1;
        mateCelebrationDismissed = false;
        configureClock();
        renderBoard();
        if (online && role === "host" && connection && connection.open) sendPosition();
      }

      function updateChatControls() {
        const ready = online && !!connection && connection.open;
        $("chatCard").hidden = !online;
        $("chatInput").disabled = !ready;
        $("sendChat").disabled = !ready;
      }

      function addChatMessage(author, text, ownMessage) {
        const messages = $("chatMessages");
        messages.querySelector(".chat-empty")?.remove();
        const item = document.createElement("div");
        item.className = `chat-message${ownMessage ? " own" : ""}`;
        const authorElement = document.createElement("span");
        authorElement.className = "chat-author";
        authorElement.textContent = author;
        const textElement = document.createElement("span");
        textElement.className = "chat-text";
        textElement.textContent = text;
        item.append(authorElement, textElement);
        messages.appendChild(item);
        messages.scrollTop = messages.scrollHeight;
      }

      function receiveChatMessage(text) {
        if (typeof text !== "string") return;
        const message = text.trim();
        if (!message || message.length > 500) return;
        addChatMessage("Opponent", message, false);
      }

      function sendChat(event) {
        event.preventDefault();
        const input = $("chatInput");
        const message = input.value.trim();
        if (!message) return;
        if (!online || !connection || !connection.open) {
          showToast("Connect to your opponent before sending a message.");
          return;
        }
        if (message.length > 500) {
          showToast("Messages must be 500 characters or fewer.");
          return;
        }
        connection.send({ type: "chat", text: message });
        addChatMessage("You", message, true);
        input.value = "";
      }

      function clearChat() {
        const messages = $("chatMessages");
        messages.replaceChildren();
        const empty = document.createElement("p");
        empty.className = "chat-empty";
        empty.textContent = "Chat is available while you are connected.";
        messages.appendChild(empty);
      }

      function showToast(message) {
        const toast = $("toast");
        toast.textContent = message;
        toast.classList.add("visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("visible"), 2600);
      }

      function setMode(mode) {
        const isOnline = mode === "online";
        $("localTab").classList.toggle("active", !isOnline);
        $("onlineTab").classList.toggle("active", isOnline);
        $("localTab").setAttribute("aria-selected", String(!isOnline));
        $("onlineTab").setAttribute("aria-selected", String(isOnline));
        $("localPane").hidden = isOnline;
        $("onlinePane").hidden = !isOnline;
      }

      $("localTab").addEventListener("click", () => setMode("local"));
      $("onlineTab").addEventListener("click", () => setMode("online"));
      $("localNewGame").addEventListener("click", () => {
        closePeer();
        $("roomBox").hidden = true;
        $("createRoom").disabled = false;
        resetGame();
        setMode("local");
        showToast("New local game started.");
      });
      $("resetGame").addEventListener("click", resetGame);
      $("flipBoard").addEventListener("click", () => { flipped = !flipped; renderBoard(); });
      $("chatForm").addEventListener("submit", sendChat);
      $("analyzeGame").addEventListener("click", startAnalysis);
      $("reviewPrevious").addEventListener("click", () => {
        reviewPly = Math.max(0, reviewPly - 1);
        renderBoard();
      });
      $("reviewNext").addEventListener("click", () => {
        reviewPly = Math.min(game.history().length, reviewPly + 1);
        renderBoard();
      });
      $("exitReview").addEventListener("click", () => {
        reviewMode = false;
        renderBoard();
      });
      $("closeVideo").addEventListener("click", closeVideo);
      $("effectVideo").addEventListener("ended", closeVideo);
      $("videoBackdrop").addEventListener("click", (event) => {
        if (event.target === $("videoBackdrop")) closeVideo();
      });
      $("closeMateCelebration").addEventListener("click", () => {
        mateCelebrationDismissed = true;
        $("mateCelebration").hidden = true;
      });
      $("boardTheme").addEventListener("change", setBoardTheme);
      $("lightSquareColor").addEventListener("input", setBoardTheme);
      $("darkSquareColor").addEventListener("input", setBoardTheme);
      $("timeControl").addEventListener("change", () => {
        try {
          localStorage.setItem("chess-larping-time-control", $("timeControl").value);
        } catch (error) {
          console.warn("Could not save the selected time control:", error);
        }
        if (!game.history().length) configureClock();
        if (online && (!connection || !connection.open)) pauseClock();
        renderBoard();
      });
      $("rapidSequenceEffect").addEventListener("change", () => {
        try {
          localStorage.setItem("chess-larping-fast-sequence-video", String($("rapidSequenceEffect").checked));
        } catch (error) {
          console.warn("Could not save the media effect setting:", error);
        }
      });

      $("createRoom").addEventListener("click", () => {
        if (typeof Peer === "undefined") {
          showToast("Online play couldn't load. Check your connection and refresh.");
          return;
        }
        closePeer();
        $("createRoom").disabled = true;
        $("roomBox").hidden = false;
        $("roomCode").textContent = "Connecting…";
        $("roomStatus").textContent = "Setting up your room…";
        $("roomStatus").classList.remove("connected", "warning");
        resetGame();
        pauseClock();
        peer = new Peer();
        peer.on("open", (id) => {
          $("roomCode").textContent = id;
          $("roomStatus").textContent = "Waiting for your friend to join…";
          role = "host";
          online = true;
          $("createRoom").disabled = false;
          renderBoard();
        });
        peer.on("connection", (conn) => {
          if (connection && connection.open) {
            conn.on("open", () => conn.send({ type: "busy" }));
            conn.close();
            return;
          }
          attachConnection(conn, true);
        });
        peer.on("error", (error) => {
          $("createRoom").disabled = false;
          $("roomStatus").textContent = "Room setup failed. Please try again.";
          $("roomStatus").classList.add("warning");
          showToast(error.type === "unavailable-id" ? "Room code unavailable. Try creating another." : "Couldn't connect to the room service.");
        });
      });

      $("joinRoom").addEventListener("click", () => {
        const roomId = $("roomInput").value.trim();
        if (!roomId) {
          $("roomInput").focus();
          showToast("Enter a room code first.");
          return;
        }
        if (typeof Peer === "undefined") {
          showToast("Online play couldn't load. Check your connection and refresh.");
          return;
        }
        closePeer();
        resetGame();
        pauseClock();
        $("joinRoom").disabled = true;
        $("roomStatus").textContent = "Connecting to your friend's room…";
        $("roomStatus").classList.remove("connected", "warning");
        $("roomBox").hidden = false;
        $("roomCode").textContent = roomId;
        peer = new Peer();
        peer.on("open", () => {
          role = "guest";
          const conn = peer.connect(roomId, { reliable: true });
          attachConnection(conn, false);
          const timeout = setTimeout(() => {
            if (!connection || !connection.open) {
              $("roomStatus").textContent = "Couldn't reach that room. Check the code and try again.";
              $("roomStatus").classList.add("warning");
              $("joinRoom").disabled = false;
            }
          }, 12000);
          conn.on("open", () => {
            clearTimeout(timeout);
            $("joinRoom").disabled = false;
          });
        });
        peer.on("error", (error) => {
          $("joinRoom").disabled = false;
          $("roomStatus").textContent = "Couldn't join. Check the room code and try again.";
          $("roomStatus").classList.add("warning");
          showToast(error.type === "peer-unavailable" ? "That room code wasn't found." : "Couldn't connect to the room service.");
        });
      });

      $("copyRoom").addEventListener("click", async () => {
        const code = $("roomCode").textContent;
        if (!code || code === "Connecting…") return;
        try {
          await navigator.clipboard.writeText(code);
          showToast("Room code copied.");
        } catch (error) {
          $("roomInput").value = code;
          $("roomInput").select();
          showToast("Room code selected — copy it to share.");
        }
      });
      $("roomInput").addEventListener("keydown", (event) => {
        if (event.key === "Enter") $("joinRoom").click();
      });

      try {
        const savedTimeControl = localStorage.getItem("chess-larping-time-control");
        if ([...$("timeControl").options].some((option) => option.value === savedTimeControl)) {
          $("timeControl").value = savedTimeControl;
        }
        $("rapidSequenceEffect").checked = localStorage.getItem("chess-larping-fast-sequence-video") !== "false";
      } catch (error) {
        console.warn("Could not load saved game settings:", error);
      }
      configureClock();
      clockInterval = setInterval(handleClockTick, 100);
      setBoardTheme();
      renderBoard();
    })();
