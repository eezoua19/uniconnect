import { useEffect, useRef } from 'react';

/**
 * Aperçu de ce qu'on présente : en le touchant ou en le faisant glisser, on déplace un point laser qui apparaît aussi chez les autres
 * (il est dessiné dans l'image envoyée). Le doigt levé, le point disparaît.
 */
export function LaserPad({ stream, aspect, onPoint, label, fit }: { stream: MediaStream | null; aspect: number; onPoint: (x?: number, y?: number) => void; label: string; fit?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [stream]);
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onPoint((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  return (
    <div className={`laser-pad${fit ? ' is-fit' : ''}`} style={{ aspectRatio: String(aspect) }} role="application" aria-label={label} title="Touchez pour montrer un point"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }}
      onPointerMove={(e) => { if (e.buttons) at(e); }}
      onPointerUp={() => onPoint()} onPointerCancel={() => onPoint()}>
      <video ref={video} autoPlay playsInline muted aria-hidden="true" />
    </div>
  );
}
