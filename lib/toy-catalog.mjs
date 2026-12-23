export const toyOpeningLocation = "Warehouse";

export const toyCategories = [
  "Hot Wheels Boulevard", "MINI GT", "Hot Wheels Car Culture",
  "Accessories & Sets", "RC Cars & Models", "Burago",
];

const boulevard = [
  "'69 Ford Mustang Boss 302", "Meyers Manx - Yellow", "Custom '01 Acura Integra GSR",
  "Ford Transit Supervan", "De Tomaso Pantera Gruppo 4", "Toyota Altezza", "Ford GT",
  "Meyers Manx - Green", "Bugatti Chiron", "Datsun 510 Wagon", "Mazda 323 GTR",
  "Porsche 911 Carrera RS 2.7", "2008 Mercedes-Benz CLK 63 AMG Black", "Maserati MC20",
  "Toyota Tacoma TRD Pro",
];
const boulevardQuantities = [1,4,3,3,2,2,1,2,1,2,4,1,2,1,1];

/** @type {[string,string,number,number,number,number,number,number,number][]} */
const rows = [
  ...boulevard.map((model,index)=>/** @type {[string,string,number,number,number,number,number,number,number]} */ ([
    toyCategories[0], "Hot Wheels Premium Boulevard "+model, boulevardQuantities[index], 0, 2449, 1249, 1449, 999, 849,
  ])),
  [toyCategories[1],"MINI GT Nissan Skyline GT-R (NISMO BNR32 CRS Version) - Dark Metal Gray",3,0,2499,1749,1999,1399,1249],
  [toyCategories[1],"MINI GT Subaru Impreza WRC98 #3 - 1998 Rally Monte-Carlo, 3rd Place",2,0,2499,1749,1999,1399,1249],
  [toyCategories[1],"MINI GT LB-Silhouette WORKS Lamborghini Murcielago GT EVO",7,0,2599,1899,2199,1499,1299],
  [toyCategories[1],"MINI GT Nissan S15 Silvia",2,0,2599,1899,2199,1499,1299],
  [toyCategories[2],"Hot Wheels Premium Car Culture '99 Honda Civic Type R (EK9) & Honda Civic Type R 2-Pack",2,1,2999,2149,2449,1699,1449],
  [toyCategories[2],"Hot Wheels Premium Car Culture Team Transport - BMW M3 E46 & HW Rally Hauler",4,0,3099,2649,3049,2099,1849],
  [toyCategories[2],"Hot Wheels Premium Car Culture BMW M Racing 2-Pack - 320 Group 5 and 2001 M3 GTR",1,1,2899,2149,2449,1699,1449],
  [toyCategories[2],"Hot Wheels Premium Car Culture Lamborghini Countach and Lancia Stratos Zero",3,0,3499,2199,2549,1799,1449],
  [toyCategories[3],"Ferrari SF-24 Charles Leclerc Monza Edition Tumbler",5,0,1499,749,849,599,499],
  [toyCategories[4],"Mini Amphibious 4WD RC Stunt Car",3,0,3499,2499,2849,1999,1549],
  [toyCategories[4],"Drift Racing C6 Mini RC Racing Car",1,0,3999,3199,3699,2599,1999],
  [toyCategories[4],"3-in-1 Laser Target RC Super Racing Car & Blaster Set",3,0,3299,2499,2849,1999,1499],
  [toyCategories[4],"1:64 RC Engineering Forklift - Speed-Regulating Alloy Model Car",17,0,3499,1999,2299,1599,1149],
  [toyCategories[4],"1:64 RC Speed-Regulating Alloy Model Dump Truck",1,2,3999,2099,2399,1699,1249],
  [toyCategories[5],"Burago 1:43 Oracle Red Bull Racing RB21 - Japan GP Livery",22,0,2499,1749,1999,1399,1049],
  [toyCategories[5],"PitPass Garage Set",1,0,5999,4399,5049,3599,2899],
];

export const toyCatalog = rows.map(([category,name,available,quantityOut,mrp,retail,circle,final,wholesale],index)=>({
  id:`TOY-${String(index+1).padStart(3,"0")}`,category,name,available,quantityOut,mrp,retail,circle,final,wholesale,
}));
