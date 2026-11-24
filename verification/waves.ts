import { createState, type Grid } from "../src/core/grid";
import type { CaseDefinition, Metric } from "./types";

const gravity = 9.81;
const leftDepth = 1;
const leftSpeed = Math.sqrt(gravity * leftDepth);
const outputTime = 1;

function fanDepth(speed: number): number {
  return ((2 * leftSpeed - speed) / 3) ** 2 / gravity;
}

function stokerStar(rightDepth: number) {
  // Match the left rarefaction velocity to the right shock velocity.
  // The former decreases and the latter increases over this bracket.
  let lower = rightDepth;
  let upper = leftDepth;
  for (let i = 0; i < 50; i++) {
    const depth = (lower + upper) / 2;
    const rarefactionVelocity = 2 * (leftSpeed - Math.sqrt(gravity * depth));
    const shockVelocity =
      (depth - rightDepth) * Math.sqrt((gravity / 2) * (1 / depth + 1 / rightDepth));
    if (rarefactionVelocity > shockVelocity) lower = depth;
    else upper = depth;
  }
  const depth = (lower + upper) / 2;
  const waveSpeed = Math.sqrt(gravity * depth);
  const velocity = 2 * (leftSpeed - waveSpeed);
  return {
    depth,
    tailSpeed: velocity - waveSpeed,
    shockSpeed: (depth * velocity) / (depth - rightDepth),
  };
}

function downstreamCrossing(
  x: number[],
  h: number[],
  level: number,
): number | null {
  for (let i = h.length - 2; i >= 0; i--) {
    if (h[i] >= level && h[i + 1] < level) {
      const weight = (h[i] - level) / (h[i] - h[i + 1]);
      return x[i] + weight * (x[i + 1] - x[i]);
    }
  }
  return null;
}

export function waveCase(id: "ritter" | "stoker", nx: number): CaseDefinition {
  const grid: Grid = { nx, ny: 4, dx: 20 / nx, dy: 1 };
  const initial = createState(grid);
  const x = Array.from({ length: nx }, (_, i) => -10 + (i + 0.5) * grid.dx);
  const rightDepth = id === "stoker" ? 0.25 : 0;
  const star = id === "stoker" ? stokerStar(rightDepth) : undefined;
  for (let i = 0; i < initial.h.length; i++) {
    initial.h[i] = x[i % nx] < 0 ? leftDepth : rightDepth;
  }
  // Ritter (1892) and Stoker (1957), as catalogued in SWASHES.
  const analytic = x.map((position) => {
    const speed = position / outputTime;
    if (speed <= -leftSpeed) return leftDepth;
    if (star) {
      if (speed <= star.tailSpeed) return fanDepth(speed);
      return speed < star.shockSpeed ? star.depth : rightDepth;
    }
    return speed < 2 * leftSpeed ? fanDepth(speed) : 0;
  });

  return {
    id,
    grid,
    initial,
    options: { gravity, cfl: 0.4, manning: 0 },
    times: [outputTime],
    evaluate(samples) {
      const final = samples[0];
      const rowStart = Math.floor(grid.ny / 2) * nx;
      const numeric = Array.from(final.h.subarray(rowStart, rowStart + nx));
      let error = 0;
      let exactDepthSum = 0;
      for (let i = 0; i < final.h.length; i++) {
        const exactDepth = analytic[i % nx];
        error += Math.abs(final.h[i] - exactDepth);
        exactDepthSum += exactDepth;
      }
      const metrics: Metric[] = [
        {
          id: "depth-l1",
          value: error / exactDepthSum,
          tolerance: 0.02,
          unit: "fraction",
        },
      ];
      if (star) {
        const crossing = downstreamCrossing(x, numeric, (star.depth + rightDepth) / 2);
        metrics.push({
          id: "shock-position",
          value:
            crossing === null
              ? null
              : Math.abs(crossing - star.shockSpeed * outputTime) / grid.dx,
          tolerance: 2,
          unit: "cells",
        });
      }
      return {
        metrics,
        profile: { axis: "x", quantity: "h", unit: "m", x, numeric, analytic },
      };
    },
  };
}
