import Image from "next/image";
import Link from "next/link";
import { currentUser } from "@/server/session";

export default async function Navbar() {
  const user = await currentUser();
  return (
    <nav className="navbar bg-dark border-bottom">
      <div className="container">
        <Link href="/" className="navbar-brand d-flex align-items-center gap-2 fw-bold">
          <Image src="/logo.png" alt="" width={40} height={40} className="rounded-circle" />
          TOWER
        </Link>
        <div className="d-flex align-items-center gap-3">
          {user ? (
            <>
              <Link href="/tickets">My tickets</Link>
              <span className="text-secondary">{user.username}</span>
              <Link href="/login" className="btn btn-outline-secondary btn-sm">Switch user</Link>
            </>
          ) : (
            <Link href="/login" className="btn btn-primary btn-sm">Log in</Link>
          )}
        </div>
      </div>
    </nav>
  );
}
