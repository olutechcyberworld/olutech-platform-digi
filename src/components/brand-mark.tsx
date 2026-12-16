import Image from "next/image";

// The files are in public/brand. They are served as they are (unoptimized): the Cloudflare adapter has no image service
// bound, and a 256 px logo does not need one.
const SYMBOL = { src: "/brand/olutech-symbol.png", width: 218, height: 256 } as const;
const LOGO = { src: "/brand/olutech-logo.png", width: 372, height: 296 } as const;

/** The symbol alone, for a header or a small mark. Decorative: put the brand's name in text beside it. */
export function BrandMark({ height = 38 }: { height?: number }) {
  return <Image src={SYMBOL.src} alt="" width={Math.round((SYMBOL.width * height) / SYMBOL.height)} height={height} unoptimized priority />;
}

/** The full logo with its wordmark, for a footer or any place with room. The wordmark says the name, so the image has it as its text. */
export function BrandLogo({ width = 132 }: { width?: number }) {
  return <Image src={LOGO.src} alt="Olutech" width={width} height={Math.round((LOGO.height * width) / LOGO.width)} unoptimized />;
}
