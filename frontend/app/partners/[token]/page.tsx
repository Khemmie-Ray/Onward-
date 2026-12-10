import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PartnerReferrals } from "@/components/partners/PartnerReferrals";
import { loadPartnerByToken } from "@/lib/data/partners";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Onward · Partner dashboard",
  robots: { index: false, follow: false },
};

export default async function PartnerPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const stats = await loadPartnerByToken(token.toLowerCase());
  if (!stats) notFound();

  return (
    <div className="min-h-screen bg-canvas text-indigo">
      <header className="mx-auto flex w-full lg:w-[90%] md:w-[90%] items-center justify-between px-5 py-5 md:px-8">
        <Link href="/" aria-label="Onward home">
          <Image
            src="/images/m-logo.png"
            width={130}
            height={130}
            alt="Onward"
            priority
          />
        </Link>
      </header>
      <main className="mx-auto w-full lg:w-[90%] md:w-[90%] px-5 pb-12 md:px-8">
        <PartnerReferrals stats={stats} />
      </main>
    </div>
  );
}
