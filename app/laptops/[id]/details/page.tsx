import { Suspense } from "react";
import { LaptopExperience } from "../experience";
import LaptopLoading from "../loading";

export default function LaptopDetailsPage({ params }: PageProps<"/laptops/[id]/details">) {
  return <Suspense fallback={<LaptopLoading />}><LaptopExperience params={params} page="details" /></Suspense>;
}
