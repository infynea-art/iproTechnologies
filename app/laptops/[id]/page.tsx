import { Suspense } from "react";
import { LaptopExperience } from "./experience";
import LaptopLoading from "./loading";

export default function LaptopPage({ params }: PageProps<"/laptops/[id]">) {
  return <Suspense fallback={<LaptopLoading />}><LaptopExperience params={params} page="photos" /></Suspense>;
}
