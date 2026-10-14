import { permanentRedirect } from "next/navigation";

export default function LegacySponsorOffersPage() {
  permanentRedirect("/sponsors/agreements");
}
