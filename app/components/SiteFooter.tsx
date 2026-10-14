import Link from "next/link";
import { BrandMark } from "./BrandMark";

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div>
        <Link className="brand-lockup" href="/">
          <BrandMark />
          <span>GIDAN</span>
        </Link>
        <p>성과가 쌓이는 만큼 후원이 도착합니다</p>
      </div>
      <div className="footer-links">
        <Link href="/challenges">퀘스트</Link>
        <Link href="/developers">개발자</Link>
        <Link href="/sponsors">후원사</Link>
      </div>
      <span className="footer-note">GIDAN Labs · GIWA Sepolia 테스트넷</span>
    </footer>
  );
}
