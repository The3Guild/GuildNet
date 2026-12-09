"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface SpherePoint {
  phi: number;
  theta: number;
  isGlyph: boolean;
  isAccent: boolean;
  glyph: string;
  baseSize: number;
  flickerPhase: number;
}

const GLYPHS = ["0", "1", ":", "·", "|", "+", "x", "4", "2", "a", "f", "—"];

function buildSpherePoints(): SpherePoint[] {
  const points: SpherePoint[] = [];
  const rings = 28;
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let r = 0; r < rings; r++) {
    const v = (r + 0.5) / rings;
    const phi = (v - 0.5) * Math.PI * 0.94;
    const cosPhi = Math.cos(phi);
    const count = Math.max(8, Math.round(54 * cosPhi));
    for (let c = 0; c < count; c++) {
      const theta = (c / count) * Math.PI * 2 + (r % 2) * (Math.PI / count);
      const isGlyph = rand() < 0.27;
      const isAccent = rand() < 0.11;
      points.push({
        phi,
        theta,
        isGlyph,
        isAccent,
        glyph: GLYPHS[Math.floor(rand() * GLYPHS.length)],
        baseSize: isGlyph ? 9.5 + rand() * 1.5 : 1.15 + rand() * 1.15,
        flickerPhase: rand() * 100,
      });
    }
  }
  return points;
}

interface HeroGlyphSphereProps {
  children: React.ReactNode;
  className?: string;
}

export function HeroGlyphSphere({ children, className }: HeroGlyphSphereProps) {
  const stageRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const points = buildSpherePoints();
    const reduced =
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

    let width = 0;
    let height = 0;
    let dpr = 1;
    let radius = 260;

    function resize() {
      if (!stage || !canvas) return;
      const rect = stage.getBoundingClientRect();
      width = Math.max(320, rect.width || window.innerWidth);
      height = Math.max(460, rect.height || 640);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      radius = Math.min(width * 0.42, height * 0.44, 320);
    }
    resize();

    let rotY = 0.4;
    let rotX = 0.22;
    let velY = 0.0026;
    let velX = 0.0004;
    let targetTiltX = 0;
    let targetTiltY = 0;
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;
    let rafId: number | null = null;
    const startTs = performance.now();

    function onPointerDown(e: PointerEvent) {
      if ((e.target as HTMLElement)?.closest("a, button")) return;
      isDragging = true;
      setDragging(true);
      lastX = e.clientX;
      lastY = e.clientY;
      velX = 0;
      velY = 0;
      try {
        stage?.setPointerCapture(e.pointerId);
      } catch {}
    }

    function onPointerMove(e: PointerEvent) {
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / (rect.width || 1) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / (rect.height || 1) - 0.5) * 2;
      targetTiltY = nx * 0.14;
      targetTiltX = -ny * 0.12;

      if (!isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      velY = dx * 0.0042;
      velX = dy * 0.0042;
      rotY += velY;
      rotX += velX;
    }

    function onPointerUp(e: PointerEvent) {
      if (!isDragging) return;
      isDragging = false;
      setDragging(false);
      try {
        stage?.releasePointerCapture(e.pointerId);
      } catch {}
    }

    function onPointerLeave() {
      targetTiltX = 0;
      targetTiltY = 0;
    }

    stage.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    stage.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("resize", resize, { passive: true });

    const draw = (now: number) => {
      if (!ctx) return;
      const t = reduced ? 0 : (now - startTs) * 0.001;

      if (!isDragging && !reduced) {
        velY = velY * 0.94 + 0.0024 * 0.06;
        velX = velX * 0.94 + 0.0003 * 0.06;
        rotY += velY;
        rotX += velX;
      }

      const rx = rotX + targetTiltX;
      const ry = rotY + targetTiltY;
      const cosX = Math.cos(rx);
      const sinX = Math.sin(rx);
      const cosY = Math.cos(ry);
      const sinY = Math.sin(ry);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const fov = radius * 3.15;

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const wave =
          1 +
          0.085 * Math.sin(3 * p.phi + t * 0.85) * Math.cos(2 * p.theta - t * 0.6) +
          0.045 * Math.sin(5 * p.theta + 2 * p.phi + t * 0.45);
        const r = radius * wave;
        const cosPhi = Math.cos(p.phi);

        const x0 = r * cosPhi * Math.cos(p.theta);
        const y0 = r * Math.sin(p.phi);
        const z0 = r * cosPhi * Math.sin(p.theta);

        const x1 = x0 * cosY - z0 * sinY;
        const z1 = x0 * sinY + z0 * cosY;
        const y2 = y0 * cosX - z1 * sinX;
        const z2 = y0 * sinX + z1 * cosX;

        const scale = fov / (fov - z2);
        const sx = cx + x1 * scale;
        const sy = cy + y2 * scale;

        const depth = Math.max(0, Math.min(1, (z2 + radius * 1.15) / (2.3 * radius)));
        let alpha = 0.05 + Math.pow(depth, 1.55) * 0.84;

        // Soft elliptical readability attenuation behind centered hero copy
        const ex = (sx - cx) / Math.min(280, width * 0.34);
        const ey = (sy - cy) / 135;
        const centerDistSq = ex * ex + ey * ey;
        if (centerDistSq < 1.35) {
          const dim = 0.28 + 0.72 * Math.min(1, centerDistSq / 1.35);
          alpha *= dim;
        }

        if (alpha < 0.03) continue;

        const rgb = p.isAccent ? "245, 158, 11" : "243, 239, 232";
        ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;

        if (p.isGlyph && depth > 0.32) {
          const px = Math.max(8, Math.round(p.baseSize * scale));
          ctx.font = `500 ${px}px "JetBrains Mono", monospace`;
          const ch =
            !reduced && Math.sin(t * 2.2 + p.flickerPhase) > 0.985
              ? GLYPHS[(i + Math.floor(t * 3)) % GLYPHS.length]
              : p.glyph;
          ctx.fillText(ch, sx, sy);
        } else {
          const sz = Math.max(1.0, p.baseSize * scale);
          ctx.fillRect(sx - sz * 0.5, sy - sz * 0.5, sz, sz);
        }
      }

      if (!reduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw(startTs);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      stage.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      stage.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <section
      ref={stageRef}
      aria-label="GuildNet Hero — drag to rotate 3D agent mesh"
      className={cn(
        "relative min-h-[580px] sm:min-h-[calc(100svh-64px)] max-h-[860px] flex items-center justify-center overflow-hidden px-4 sm:px-6 py-14 sm:py-16 select-none",
        dragging ? "cursor-grabbing" : "cursor-grab",
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 w-full h-full block touch-pan-y"
      />
      {children}
    </section>
  );
}
