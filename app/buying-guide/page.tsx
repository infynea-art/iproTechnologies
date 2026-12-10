import type { Metadata } from "next";
import Link from "next/link";
import { storeContact } from "@/lib/store-contact";
import { StoreIcon } from "../store-icon";
import { StoreFooter, StoreHeader } from "../store-shell";

export const metadata: Metadata = { title: "Buying Guide | iPro Technologies" };

const topics = [
  { icon: "laptop", title: "Choosing the Right Laptop", question: "Which laptop suits my work?", answer: "Start with your everyday tasks. For browsing, classes and office work, prioritize a comfortable keyboard, a clear screen and a reliable SSD. If you use large spreadsheets, run virtual machines or switch between many apps, compare models with more memory and a stronger processor. If you travel regularly, factor in weight and battery health." },
  { icon: "specs", title: "Understanding Specifications", question: "Which specifications should I compare?", answer: "Compare the full processor model, RAM and SSD capacity. If you regularly keep many apps open, look at the 16 GB options. Check the screen size, resolution and touchscreen support, and use the product’s Details page to see whether RAM can be upgraded." },
  { icon: "condition", title: "Checking Laptop Condition", question: "What should I inspect on a used laptop?", answer: "Ask for photos of the unit you’ll receive. Check the hinges, keyboard, trackpad, ports, screen and casing. Confirm what’s included, especially the charger, and quote the exact model and configuration when asking about a listing." },
  { icon: "battery", title: "Battery & Performance", question: "How can I assess battery health and performance?", answer: "Ask for the battery’s current capacity relative to its original capacity and whether it holds a charge during normal use. If you visit the store, try the laptop unplugged and test the tasks or apps you expect to run. Actual runtime varies with workload and screen brightness." },
  { icon: "monitor", title: "Monitors & Accessories", question: "Will this monitor or accessory work with my setup?", answer: "Match the monitor’s inputs to your computer’s outputs, such as HDMI, DisplayPort or VGA. Confirm whether a stand and cable are included. For USB-C, check whether your device supports video output and whether the display can provide enough power to charge it." },
  { icon: "warranty", title: "Warranty & Service", question: "What coverage applies to my purchase?", answer: "Ask which warranty and service terms apply to the exact unit, what they cover and how to request support. Confirm any exclusions, including batteries and chargers, and keep your invoice and the written terms." },
  { icon: "calendar", title: "Booking & Store Visits", question: "Can I book online or try a laptop in store?", answer: "Check the product’s Details page for any advance booking option. Before paying or travelling, confirm stock, the price, which showroom has the unit and when it’s open. Use the Contact page for directions to either store." },
] as const;

export default function BuyingGuidePage() {
  const { enquiryUrl, callUrl } = storeContact();
  const enquiry = enquiryUrl ? `${enquiryUrl}?text=${encodeURIComponent("Hi, I’d like help choosing a laptop based on my requirements and budget.")}` : callUrl;
  return (
    <>
      <StoreHeader page="guide" />
      <main id="main" className="store-page">
        <div className="store-page-content">
          <header className="store-page-intro">
            <p className="showroom-kicker">THE IPRO BUYING GUIDE</p>
            <h1>Choose Smarter. Buy Better.</h1>
            <p>Everything you need to know before choosing your next laptop.</p>
          </header>
          <div className="buying-topics">
            {topics.map(({ icon, title, question, answer }) => (
              <details className="buying-topic" key={title}>
                <summary><StoreIcon name={icon} /><span><strong>{title}</strong><span>{question}</span></span><span className="buying-indicator" aria-hidden="true" /></summary>
                <p className="buying-answer">{answer}</p>
              </details>
            ))}
          </div>
          <section className="store-page-card buying-cta">
            <h2>Still unsure which laptop to choose?</h2>
            <p>Our team can help you find the right laptop based on your requirements and budget.</p>
            {enquiry ? <a className="showroom-button showroom-button-light" href={enquiry} {...(enquiryUrl ? { target: "_blank", rel: "noopener noreferrer" } : {})}>Talk to Our Experts</a>
              : <Link className="showroom-button showroom-button-light" href="/contact#product-enquiries">Talk to Our Experts</Link>}
          </section>
        </div>
      </main>
      <StoreFooter />
    </>
  );
}
