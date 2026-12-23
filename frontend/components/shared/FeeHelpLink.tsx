import { ExternalLink } from "lucide-react";
import { NO_FEE_MESSAGE, TELEGRAM_URL } from "@/constants/links";

export function FeeHelpLink({ message }: { message?: string | null }) {
  if (message !== NO_FEE_MESSAGE) return null;
  return (
    <>
      {" "}
      <a
        href={TELEGRAM_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-0.5 font-bold underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        Ask on Telegram
        <ExternalLink size={11} strokeWidth={2.5} />
      </a>
    </>
  );
}
