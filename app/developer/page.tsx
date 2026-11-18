import { StaffWorkspace } from "../staff/workspace";

export const metadata = { title: "Developer | iPro Technologies", robots: { index: false, follow: false } };

export default function DeveloperPage({ searchParams }: PageProps<"/developer">) {
  return <StaffWorkspace role="developer" searchParams={searchParams} />;
}
