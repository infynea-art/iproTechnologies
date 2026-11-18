import { StaffWorkspace } from "../staff/workspace";

export const metadata = { title: "Admin | iPro Technologies", robots: { index: false, follow: false } };

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return <StaffWorkspace role="admin" searchParams={searchParams} />;
}
