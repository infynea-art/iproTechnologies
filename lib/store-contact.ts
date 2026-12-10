export const stores = [
  {
    city: "Bangalore",
    stockLocation: "Bangalore store",
    area: "HSR Layout",
    address: "234, Ground Floor, 16th Cross, 9th Main Road, Sector 6, HSR Layout, Bengaluru, Karnataka 560102.",
    directions: "https://www.google.com/maps/dir/?api=1&destination=234%2C+Ground+Floor+16th+Cross%2C+9th+Main+Rd%2C+Sector+6%2C+HSR+Layout%2C+Bengaluru%2C+Karnataka+560102",
  },
  {
    city: "Chennai",
    stockLocation: "Chennai store",
    area: "Tambaram",
    address: "8, Thiruvenkadam Street, East Tambaram, Selaiyur, Tambaram, Chennai, Tamil Nadu 600073.",
    directions: "https://www.google.com/maps/dir/?api=1&destination=8%2C+Thiruvenkadam+St%2C+East+Tambaram%2C+Selaiyur%2C+Tambaram%2C+Chennai%2C+Tamil+Nadu+600073",
  },
] as const;

export function storeContact() {
  const phone = process.env.STORE_PHONE_NUMBER?.trim();
  const whatsapp = process.env.STORE_WHATSAPP_NUMBER?.trim();
  const callNumber = phone && /^\+[1-9]\d{7,14}$/.test(phone) ? phone : "+919110207374";
  const whatsappNumber = whatsapp && /^[1-9]\d{7,14}$/.test(whatsapp) ? whatsapp : callNumber.slice(1);

  return {
    callUrl: `tel:${callNumber}`,
    enquiryUrl: `https://wa.me/${whatsappNumber}`,
  };
}
