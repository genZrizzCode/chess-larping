// Copyright (C) 2026 shuputush. Licensed under the GNU GPL-3.0-or-later.
import { Chessground } from "https://cdn.jsdelivr.net/npm/@lichess-org/chessground@10.5.0/+esm";

const Chess = window.Chess;
const $ = (id) => document.getElementById(id);
const boardEl = $("editorBoard");
const PIECES = [
  { type: "p", role: "pawn", name: "Pawn", glyph: { white: "♙", black: "♟" } },
  { type: "n", role: "knight", name: "Knight", glyph: { white: "♘", black: "♞" } },
  { type: "b", role: "bishop", name: "Bishop", glyph: { white: "♗", black: "♝" } },
  { type: "r", role: "rook", name: "Rook", glyph: { white: "♖", black: "♜" } },
  { type: "q", role: "queen", name: "Queen", glyph: { white: "♕", black: "♛" } },
  { type: "k", role: "king", name: "King", glyph: { white: "♔", black: "♚" } }
];

if (typeof Chess === "undefined") {
  $("editorMessage").textContent = "Chess rules failed to load. Check your connection and refresh.";
  $("editorMessage").classList.add("error");
} else {
  let boardPieces = new Map();
  let selectedType = "p";
  let orientation = "white";
  let ground = null;

  function showMessage(message, isError = false) {
    $("editorMessage").textContent = message;
    $("editorMessage").classList.toggle("error", isError);
  }

  function renderPalette() {
    const palette = $("piecePalette");
    palette.replaceChildren();
    PIECES.forEach((piece) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `piece-choice${selectedType === piece.type ? " selected" : ""}`;
      button.textContent = piece.glyph[$("pieceColor").value];
      button.title = `${$("pieceColor").value} ${piece.name}`;
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(selectedType === piece.type));
      button.addEventListener("click", () => {
        selectedType = piece.type;
        renderPalette();
        showMessage(`Choose a square for a ${$("pieceColor").value} ${piece.name.toLowerCase()}.`);
      });
      palette.appendChild(button);
    });
  }

  function placementFen() {
    const rows = [];
    for (let rank = 8; rank >= 1; rank -= 1) {
      let row = "";
      let empty = 0;
      for (let file = 0; file < 8; file += 1) {
        const key = `${"abcdefgh"[file]}${rank}`;
        const piece = boardPieces.get(key);
        if (!piece) {
          empty += 1;
          continue;
        }
        if (empty) {
          row += empty;
          empty = 0;
        }
        const letter = PIECES.find(({ role }) => role === piece.role).type;
        row += piece.color === "white" ? letter.toUpperCase() : letter;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join("/");
  }

  function currentFen() {
    const castling = $("castlingRights").value.trim() || "-";
    const enPassant = $("enPassant").value.trim() || "-";
    const halfmove = $("halfmoveClock").value || "0";
    const fullmove = $("fullmoveNumber").value || "1";
    return `${placementFen()} ${$("sideToMove").value} ${castling} ${enPassant} ${halfmove} ${fullmove}`;
  }

  function renderPosition() {
    const fen = currentFen();
    $("fenInput").value = fen;
    ground.set({
      fen,
      orientation,
      turnColor: $("sideToMove").value === "w" ? "white" : "black",
      coordinates: true,
      animation: { enabled: false },
      movable: { free: false, color: "both", dests: new Map() },
      premovable: { enabled: false },
      events: { select: editSquare }
    });
  }

  function editSquare(key) {
    if (!key) return;
    const piece = selectedType
      ? { color: $("pieceColor").value, role: PIECES.find(({ type }) => type === selectedType).role }
      : undefined;
    if (piece) boardPieces.set(key, piece);
    else boardPieces.delete(key);
    ground.setPieces(new Map([[key, piece]]));
    $("fenInput").value = currentFen();
    showMessage(piece ? `${piece.color} ${piece.role} placed on ${key}.` : `Cleared ${key}.`);
  }

  function positionFromChess(chess) {
    boardPieces = new Map();
    chess.board().forEach((row, rowIndex) => {
      row.forEach((piece, fileIndex) => {
        if (!piece) return;
        const role = PIECES.find(({ type }) => type === piece.type).role;
        const key = `${"abcdefgh"[fileIndex]}${8 - rowIndex}`;
        boardPieces.set(key, { color: piece.color === "w" ? "white" : "black", role });
      });
    });
    renderPosition();
  }

  function loadFen(fen) {
    try {
      const chess = new Chess();
      if (!chess.load(fen.trim())) throw new Error("That FEN position is invalid.");
      const fields = chess.fen().split(/\s+/);
      $("sideToMove").value = fields[1];
      $("castlingRights").value = fields[2];
      $("enPassant").value = fields[3];
      $("halfmoveClock").value = fields[4];
      $("fullmoveNumber").value = fields[5];
      positionFromChess(chess);
      showMessage("FEN position loaded.");
    } catch (error) {
      showMessage(error.message || "That FEN position is invalid.", true);
    }
  }

  function usePosition() {
    const fen = currentFen();
    try {
      const chess = new Chess();
      if (!chess.load(fen)) throw new Error("This position is not valid for a chess game.");
      localStorage.setItem("chess-larping-editor-fen", chess.fen());
      window.location.href = "index.html";
    } catch (error) {
      showMessage(error.message || "This position could not be saved.", true);
    }
  }

  if (typeof Chessground === "function") {
    ground = Chessground(boardEl, {
      fen: "start",
      coordinates: true,
      movable: { free: false, color: "both", dests: new Map() },
      premovable: { enabled: false },
      events: { select: editSquare }
    });
    const initialGame = new Chess();
    $("fenInput").value = initialGame.fen();
    positionFromChess(initialGame);
    renderPalette();
  } else {
    showMessage("Chessground failed to load. Check your connection and refresh.", true);
  }

  $("pieceColor").addEventListener("change", renderPalette);
  $("erasePiece").addEventListener("click", () => {
    selectedType = null;
    renderPalette();
    showMessage("Choose a square to erase.");
  });
  $("sideToMove").addEventListener("change", () => {
    renderPosition();
    showMessage(`${$("sideToMove").value === "w" ? "White" : "Black"} to move.`);
  });
  ["castlingRights", "enPassant", "halfmoveClock", "fullmoveNumber"].forEach((id) => {
    $(id).addEventListener("input", () => {
      $("fenInput").value = currentFen();
      ground.set({
        fen: currentFen(),
        orientation,
        turnColor: $("sideToMove").value === "w" ? "white" : "black",
        coordinates: true,
        movable: { free: false, color: "both", dests: new Map() },
        premovable: { enabled: false },
        events: { select: editSquare }
      });
    });
  });
  $("applyFen").addEventListener("click", () => loadFen($("fenInput").value));
  $("startPosition").addEventListener("click", () => {
    ["castlingRights", "enPassant", "halfmoveClock", "fullmoveNumber"].forEach((id, index) => {
      $(id).value = ["KQkq", "-", "0", "1"][index];
    });
    $("sideToMove").value = "w";
    positionFromChess(new Chess());
    showMessage("Starting position restored.");
  });
  $("clearPosition").addEventListener("click", () => {
    boardPieces = new Map();
    renderPosition();
    showMessage("Board cleared. Add pieces or load a FEN position.");
  });
  $("copyFen").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(currentFen());
      showMessage("FEN copied.");
    } catch (error) {
      $("fenInput").focus();
      $("fenInput").select();
      showMessage("FEN selected. Copy it from the text field.");
    }
  });
  $("usePosition").addEventListener("click", usePosition);
  $("flipEditorBoard").addEventListener("click", () => {
    orientation = orientation === "white" ? "black" : "white";
    renderPosition();
  });
}
