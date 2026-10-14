import { permanentRedirect } from "next/navigation";

export default function LegacySponsorOffersMypage() {
  permanentRedirect("/sponsors/mypage");
}
