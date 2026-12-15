import { CHORDS } from "./music.js";
import { clamp, clearElement } from "./ui-helpers.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Render an inline SVG chromatic fretboard guide highlighting the target string & 4-fret span.
 * @param {HTMLElement} container
 * @param {number} stringNumber
 * @param {number} startFret
 * @param {number[]} fretNumbers
 */
export function renderChromaticDiagram(container, stringNumber, startFret, fretNumbers = []) {
  clearElement(container);
  const width = 180;
  const height = 206;
  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${stringNumber}弦 ${startFret}〜${startFret + 3}フレット クロマチック図`,
  });

  const leftX = 34;
  const stringGap = 22;
  const topY = 40;
  const fretGap = 34;
  const numFrets = 4;
  const rightX = leftX + stringGap * 5;
  const bottomY = topY + fretGap * numFrets;

  for (let f = 0; f <= numFrets; f += 1) {
    const y = topY + f * fretGap;
    const isNut = f === 0 && startFret === 1;
    svg.appendChild(
      createSvgElement("line", {
        x1: leftX,
        y1: y,
        x2: rightX,
        y2: y,
        stroke: isNut ? "#f8fafc" : "#475569",
        "stroke-width": isNut ? 5 : 1.8,
      })
    );
  }

  for (let s = 0; s < 6; s += 1) {
    const x = leftX + s * stringGap;
    const isActiveString = 6 - s === stringNumber;
    svg.appendChild(
      createSvgElement("line", {
        x1: x,
        y1: topY,
        x2: x,
        y2: bottomY,
        stroke: isActiveString ? "#38bdf8" : "#64748b",
        "stroke-width": isActiveString ? 2.8 : 1.4,
      })
    );
  }

  if (startFret > 1) {
    const label = createSvgElement("text", {
      x: 10,
      y: topY + fretGap * 0.65,
      fill: "#94a3b8",
      "font-size": "12",
      "font-weight": "700",
    });
    label.textContent = `${startFret}F`;
    svg.appendChild(label);
  }

  const x = leftX + (6 - stringNumber) * stringGap;
  fretNumbers.forEach((fNum, idx) => {
    const rel = fNum - startFret + 1;
    if (rel < 1 || rel > 4) return;
    const cy = topY + (rel - 0.5) * fretGap;
    svg.appendChild(
      createSvgElement("circle", {
        cx: x,
        cy,
        r: 9,
        fill: "#38bdf8",
      })
    );
    const txt = createSvgElement("text", {
      x,
      y: cy + 4,
      fill: "#0f172a",
      "font-size": "11",
      "font-weight": "700",
      "text-anchor": "middle",
    });
    txt.textContent = String(idx + 1);
    svg.appendChild(txt);
  });

  container.appendChild(svg);
}

/**
 * Render an inline SVG guitar chord fret diagram from CHORDS[chordName] using safe DOM APIs.
 * @param {HTMLElement} container
 * @param {string} chordName
 * @param {boolean} [compact=false]
 */
export function renderFretDiagram(container, chordName, compact = false) {
  clearElement(container);
  const chord = CHORDS[chordName];
  if (!chord) {
    return;
  }

  const width = 180;
  const height = compact ? 186 : 206;
  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${chord.name} の押さえ方`,
  });

  const leftX = 34;
  const stringGap = 22;
  const topY = 40;
  const fretGap = 34;
  const numFrets = 4;
  const rightX = leftX + stringGap * 5;
  const bottomY = topY + fretGap * numFrets;

  for (let f = 0; f <= numFrets; f += 1) {
    const y = topY + f * fretGap;
    const isNut = f === 0 && chord.baseFret === 1;
    svg.appendChild(
      createSvgElement("line", {
        x1: leftX,
        y1: y,
        x2: rightX,
        y2: y,
        stroke: isNut ? "#f8fafc" : "#475569",
        "stroke-width": isNut ? 5 : 1.8,
        "stroke-linecap": "round",
      })
    );
  }

  for (let s = 0; s < 6; s += 1) {
    const x = leftX + s * stringGap;
    svg.appendChild(
      createSvgElement("line", {
        x1: x,
        y1: topY,
        x2: x,
        y2: bottomY,
        stroke: "#94a3b8",
        "stroke-width": Math.max(1.2, 2.5 - s * 0.24),
      })
    );
  }

  if (chord.baseFret > 1) {
    const label = createSvgElement("text", {
      x: 15,
      y: topY + fretGap * 0.62,
      fill: "#fbbf24",
      "font-size": 13,
      "font-weight": 800,
      "text-anchor": "middle",
    });
    label.textContent = `${chord.baseFret}fr`;
    svg.appendChild(label);
  }

  const barreStrings = [];
  for (let s = 0; s < 6; s += 1) {
    if (chord.frets[s] === chord.baseFret && chord.fingers[s] === 1) {
      barreStrings.push(s);
    }
  }
  const hasBarre = barreStrings.length >= 2;
  const barreSet = new Set(hasBarre ? barreStrings : []);

  if (hasBarre) {
    const firstS = Math.min(...barreStrings);
    const lastS = Math.max(...barreStrings);
    const bx1 = leftX + firstS * stringGap - 9;
    const bx2 = leftX + lastS * stringGap + 9;
    const by = topY + fretGap * 0.5 - 9;
    svg.appendChild(
      createSvgElement("rect", {
        x: bx1,
        y: by,
        width: bx2 - bx1,
        height: 18,
        rx: 9,
        fill: "#38bdf8",
      })
    );
    const barreText = createSvgElement("text", {
      x: (bx1 + bx2) / 2,
      y: by + 13,
      fill: "#06131f",
      "font-size": 11,
      "font-weight": 900,
      "text-anchor": "middle",
    });
    barreText.textContent = "1";
    svg.appendChild(barreText);
  }

  for (let s = 0; s < 6; s += 1) {
    const x = leftX + s * stringGap;
    const fret = chord.frets[s];
    const finger = chord.fingers[s];

    if (fret === null || fret === undefined) {
      const mute = createSvgElement("text", {
        x,
        y: 25,
        fill: "#f43f5e",
        "font-size": 16,
        "font-weight": 800,
        "text-anchor": "middle",
      });
      mute.textContent = "×";
      svg.appendChild(mute);
    } else if (fret === 0) {
      svg.appendChild(
        createSvgElement("circle", {
          cx: x,
          cy: 20,
          r: 6,
          fill: "none",
          stroke: "#34d399",
          "stroke-width": 2.2,
        })
      );
    } else if (!barreSet.has(s)) {
      const relFret = clamp(fret - chord.baseFret + 1, 1, numFrets);
      const cy = topY + (relFret - 0.5) * fretGap;
      svg.appendChild(
        createSvgElement("circle", {
          cx: x,
          cy,
          r: 10,
          fill: "#38bdf8",
          stroke: "#0c192b",
          "stroke-width": 1.5,
        })
      );
      if (finger) {
        const fingerLabel = createSvgElement("text", {
          x,
          y: cy + 4,
          fill: "#06131f",
          "font-size": 11.5,
          "font-weight": 900,
          "text-anchor": "middle",
        });
        fingerLabel.textContent = String(finger);
        svg.appendChild(fingerLabel);
      }
    }

    if (!compact) {
      const strNum = createSvgElement("text", {
        x,
        y: bottomY + 19,
        fill: "#64748b",
        "font-size": 11,
        "font-weight": 700,
        "text-anchor": "middle",
      });
      strNum.textContent = String(6 - s);
      svg.appendChild(strNum);
    }
  }

  container.appendChild(svg);
}

/**
 * Render an inline SVG fretboard diagram for arbitrary simultaneous TAB notes `[[stringNumber, fret], ...]`.
 * @param {HTMLElement} container
 * @param {Array<[number, number]>} notes
 */
export function renderTabNotesDiagram(container, notes = []) {
  clearElement(container);
  if (!Array.isArray(notes) || notes.length === 0) {
    return;
  }

  const byString = new Map();
  const fretted = [];
  for (const entry of notes) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [strNum, fret] = entry;
    if (Number.isInteger(strNum) && strNum >= 1 && strNum <= 6 && Number.isInteger(fret) && fret >= 0) {
      byString.set(strNum, fret);
      if (fret >= 1) {
        fretted.push(fret);
      }
    }
  }
  if (byString.size === 0) {
    return;
  }

  const minFret = fretted.length > 0 ? Math.min(...fretted) : 1;
  const maxFret = fretted.length > 0 ? Math.max(...fretted) : 1;
  const baseFret = maxFret <= 4 ? 1 : minFret;
  const numFrets = 4;

  const width = 180;
  const height = 206;
  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `TAB 複数弦フォーム（${notes.map(([s, f]) => `${s}弦${f}F`).join("+")}）`,
  });

  const leftX = 34;
  const stringGap = 22;
  const topY = 40;
  const fretGap = 34;
  const rightX = leftX + stringGap * 5;
  const bottomY = topY + fretGap * numFrets;

  for (let f = 0; f <= numFrets; f += 1) {
    const y = topY + f * fretGap;
    const isNut = f === 0 && baseFret === 1;
    svg.appendChild(
      createSvgElement("line", {
        x1: leftX,
        y1: y,
        x2: rightX,
        y2: y,
        stroke: isNut ? "#f8fafc" : "#475569",
        "stroke-width": isNut ? 5 : 1.8,
        "stroke-linecap": "round",
      })
    );
  }

  for (let s = 0; s < 6; s += 1) {
    const strNum = 6 - s;
    const x = leftX + s * stringGap;
    const isActive = byString.has(strNum);
    svg.appendChild(
      createSvgElement("line", {
        x1: x,
        y1: topY,
        x2: x,
        y2: bottomY,
        stroke: isActive ? "#38bdf8" : "#64748b",
        "stroke-width": isActive ? 2.4 : 1.3,
      })
    );
  }

  if (baseFret > 1) {
    const label = createSvgElement("text", {
      x: 15,
      y: topY + fretGap * 0.62,
      fill: "#fbbf24",
      "font-size": 12,
      "font-weight": 800,
      "text-anchor": "middle",
    });
    label.textContent = `${baseFret}fr`;
    svg.appendChild(label);
  }

  for (let s = 0; s < 6; s += 1) {
    const strNum = 6 - s;
    const x = leftX + s * stringGap;
    const fret = byString.get(strNum);

    if (fret === undefined) {
      const mute = createSvgElement("text", {
        x,
        y: 25,
        fill: "#f43f5e",
        "font-size": 16,
        "font-weight": 800,
        "text-anchor": "middle",
      });
      mute.textContent = "×";
      svg.appendChild(mute);
    } else if (fret === 0) {
      svg.appendChild(
        createSvgElement("circle", {
          cx: x,
          cy: 20,
          r: 6,
          fill: "none",
          stroke: "#34d399",
          "stroke-width": 2.2,
        })
      );
    } else {
      const relFret = clamp(fret - baseFret + 1, 1, numFrets);
      const cy = topY + (relFret - 0.5) * fretGap;
      svg.appendChild(
        createSvgElement("circle", {
          cx: x,
          cy,
          r: 10,
          fill: "#38bdf8",
          stroke: "#0c192b",
          "stroke-width": 1.5,
        })
      );
      const fretText = createSvgElement("text", {
        x,
        y: cy + 4,
        fill: "#06131f",
        "font-size": fret >= 10 ? 10 : 11.5,
        "font-weight": 900,
        "text-anchor": "middle",
      });
      fretText.textContent = String(fret);
      svg.appendChild(fretText);
    }

    const numLabel = createSvgElement("text", {
      x,
      y: bottomY + 19,
      fill: "#64748b",
      "font-size": 11,
      "font-weight": 700,
      "text-anchor": "middle",
    });
    numLabel.textContent = String(strNum);
    svg.appendChild(numLabel);
  }

  container.appendChild(svg);
}

/**
 * Render a full 6-string Pentatonic Box 1 fretboard diagram.
 * Root notes are highlighted in amber ("R"), scale notes in blue, and the active note in bright cyan.
 * @param {HTMLElement} container
 * @param {Array<{ stringNumber: number, fret: number, isRoot: boolean, degree?: string }>} boxNotes
 * @param {[number, number]|null} [activeNote=null]
 */
export function renderPentatonicBoxDiagram(container, boxNotes = [], activeNote = null) {
  clearElement(container);
  if (!Array.isArray(boxNotes) || boxNotes.length === 0) {
    return;
  }

  const fretted = boxNotes.map((n) => n.fret).filter((f) => Number.isInteger(f) && f >= 1);
  const hasOpen = boxNotes.some((n) => n.fret === 0);
  const baseFret = hasOpen ? 1 : fretted.length > 0 ? Math.min(...fretted) : 1;
  const maxFret = fretted.length > 0 ? Math.max(...fretted) : baseFret + 3;
  const numFrets = Math.max(4, maxFret - baseFret + 1);

  const width = 186;
  const topY = 40;
  const fretGap = 32;
  const leftX = 36;
  const stringGap = 22;
  const rightX = leftX + stringGap * 5;
  const bottomY = topY + fretGap * numFrets;
  const height = bottomY + 30;

  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `ペンタトニック指板ボックス図（${hasOpen ? "開放〜" : `${baseFret}F〜`}${maxFret}F）`,
  });

  // Frets
  for (let f = 0; f <= numFrets; f += 1) {
    const y = topY + f * fretGap;
    const isNut = f === 0 && baseFret === 1;
    svg.appendChild(
      createSvgElement("line", {
        x1: leftX,
        y1: y,
        x2: rightX,
        y2: y,
        stroke: isNut ? "#f8fafc" : "#475569",
        "stroke-width": isNut ? 5 : 1.8,
        "stroke-linecap": "round",
      })
    );
  }

  // Strings (6th on left -> 1st on right)
  for (let s = 0; s < 6; s += 1) {
    const x = leftX + s * stringGap;
    svg.appendChild(
      createSvgElement("line", {
        x1: x,
        y1: topY,
        x2: x,
        y2: bottomY,
        stroke: "#94a3b8",
        "stroke-width": 2.4 - s * 0.25,
      })
    );
    const strNum = createSvgElement("text", {
      x,
      y: bottomY + 19,
      fill: "#64748b",
      "font-size": 11,
      "font-weight": 700,
      "text-anchor": "middle",
    });
    strNum.textContent = String(6 - s);
    svg.appendChild(strNum);
  }

  // Fret number label on left
  if (baseFret > 1) {
    const fretText = createSvgElement("text", {
      x: leftX - 8,
      y: topY + fretGap * 0.65,
      fill: "#f59e0b",
      "font-size": 12,
      "font-weight": 800,
      "text-anchor": "end",
    });
    fretText.textContent = `${baseFret}fr`;
    svg.appendChild(fretText);
  }

  const activeStr = Array.isArray(activeNote) ? activeNote[0] : null;
  const activeFret = Array.isArray(activeNote) ? activeNote[1] : null;

  for (const note of boxNotes) {
    if (!note || !Number.isInteger(note.stringNumber) || !Number.isInteger(note.fret)) continue;
    const x = leftX + (6 - note.stringNumber) * stringGap;
    const isActive = note.stringNumber === activeStr && note.fret === activeFret;

    if (note.fret === 0) {
      svg.appendChild(
        createSvgElement("circle", {
          cx: x,
          cy: 20,
          r: isActive ? 8.5 : 6.5,
          fill: isActive ? "#38bdf8" : note.isRoot ? "rgba(245, 158, 11, 0.28)" : "none",
          stroke: isActive ? "#f8fafc" : note.isRoot ? "#f59e0b" : "#34d399",
          "stroke-width": isActive ? 2.4 : 2.1,
        })
      );
      if (note.isRoot) {
        const rTxt = createSvgElement("text", {
          x,
          y: 23.5,
          fill: isActive ? "#06131f" : "#fde68a",
          "font-size": 9,
          "font-weight": 900,
          "text-anchor": "middle",
        });
        rTxt.textContent = "R";
        svg.appendChild(rTxt);
      }
      continue;
    }

    const relFret = clamp(note.fret - baseFret + 1, 1, numFrets);
    const cy = topY + (relFret - 0.5) * fretGap;

    if (isActive) {
      svg.appendChild(
        createSvgElement("circle", {
          cx: x,
          cy,
          r: 13,
          fill: "rgba(56, 189, 248, 0.28)",
        })
      );
    }

    svg.appendChild(
      createSvgElement("circle", {
        cx: x,
        cy,
        r: isActive ? 10 : 8.5,
        fill: isActive ? "#38bdf8" : note.isRoot ? "#f59e0b" : "#1e3a5f",
        stroke: isActive ? "#f8fafc" : note.isRoot ? "#fef3c7" : "#38bdf8",
        "stroke-width": isActive ? 2 : 1.5,
      })
    );

    const txt = createSvgElement("text", {
      x,
      y: cy + 3.5,
      fill: isActive || note.isRoot ? "#06131f" : "#e2e8f0",
      "font-size": 9.5,
      "font-weight": 900,
      "text-anchor": "middle",
    });
    txt.textContent = note.isRoot ? "R" : String(note.fret);
    svg.appendChild(txt);
  }

  container.appendChild(svg);
}
