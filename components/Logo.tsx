import Image from "next/image";
export default function Logo({
  size = 22,
  withWordmark = true,
  className = "",
}: {
  size?: number;
  withWordmark?: boolean;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <Image src="/logo.png" alt={withWordmark ? "" : "AgenticVenus"} width={Math.round(size * 1.6)} height={Math.round(size * 1.6)} />
      {withWordmark && (
        <span className="text-[17px] font-semibold tracking-tight text-ink">
          AgenticVenus
        </span>
      )}
    </div>
  );
}
