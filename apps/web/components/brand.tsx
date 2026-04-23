export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block rounded bg-brand-600"
      style={{ width: size, height: size }}
    />
  );
}
