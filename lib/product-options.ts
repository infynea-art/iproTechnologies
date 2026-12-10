type Upgrade = {
  capacity: string;
  extraPrice: number;
  componentId?: string;
  disabled?: boolean;
};

type AdvanceCheckout = {
  // Omit a capacity to book the included RAM or SSD for that field.
  ram?: string;
  ssd?: string;
  amount: number;
  // Use a store-issued HTTPS checkout link for this exact configuration.
  url: string;
};

export type ProductOptions = {
  showcaseSequence?: { frames: string[]; alt: string };
  photos?: { src: string; alt: string }[];
  video?: { src: string; captions?: string };
  upgrades?: { ram?: Upgrade[]; ssd?: Upgrade[] };
  advanceCheckouts?: AdvanceCheckout[];
  bookingPolicy?: { amount?: number; validity?: string; terms?: string; enabled?: boolean };
  trackedAvailability?: boolean;
  stockSource?: string;
  archived?: boolean;
  website?: { title?: string; description?: string; promotion?: string; featured?: boolean; priority?: number };
};

// Key store-provided media, upgrade prices and checkout links by listing ID.
export const productOptions: Partial<Record<string, ProductOptions>> = {};
