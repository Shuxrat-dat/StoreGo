// Демо-товары для dev-seed (T16). Только для разработки и показа: seed запрещён в production.
// Штрихкоды — внутримагазинный диапазон EAN-13 с префиксом «20» (не совпадают с реальными GTIN).

export type DemoProduct = {
  name: string;
  category: string;
  unit: "pcs" | "kg";
  salePrice: string;
  unitCost: string;
  qty: string;
  // Файл из public/products (источники и лицензии — public/products/CREDITS.txt); без фото — плитка с буквой.
  image?: string;
};

export const DEMO_PRODUCTS: DemoProduct[] = [
  { name: "Pomidor", category: "Meva-sabzavot", unit: "kg", salePrice: "18000", unitCost: "13000", qty: "124", image: "/products/tomato.jpg" },
  { name: "Bodring", category: "Meva-sabzavot", unit: "kg", salePrice: "14000", unitCost: "10000", qty: "87", image: "/products/cucumber.jpg" },
  { name: "Banan", category: "Meva-sabzavot", unit: "kg", salePrice: "16000", unitCost: "12000", qty: "36", image: "/products/banana.jpg" },
  { name: "Olma", category: "Meva-sabzavot", unit: "kg", salePrice: "12000", unitCost: "8500", qty: "43", image: "/products/apple.jpg" },
  { name: "Kartoshka", category: "Meva-sabzavot", unit: "kg", salePrice: "9000", unitCost: "6500", qty: "8", image: "/products/potato.jpg" },
  { name: "Piyoz", category: "Meva-sabzavot", unit: "kg", salePrice: "8500", unitCost: "5500", qty: "150", image: "/products/onion.jpg" },
  { name: "Sabzi", category: "Meva-sabzavot", unit: "kg", salePrice: "7000", unitCost: "4500", qty: "60", image: "/products/carrot.jpg" },
  { name: "Tovuq goʻshti", category: "Goʻsht mahsulotlari", unit: "kg", salePrice: "52000", unitCost: "43000", qty: "36", image: "/products/chicken.jpg" },
  { name: "Mol goʻshti", category: "Goʻsht mahsulotlari", unit: "kg", salePrice: "115000", unitCost: "98000", qty: "18", image: "/products/beef.jpg" },
  { name: "Sut 3.2% 1 l", category: "Sut mahsulotlari", unit: "pcs", salePrice: "18000", unitCost: "14000", qty: "62", image: "/products/milk.jpg" },
  { name: "Qatiq 0.5 l", category: "Sut mahsulotlari", unit: "pcs", salePrice: "9000", unitCost: "6800", qty: "40" },
  { name: "Pishloq", category: "Sut mahsulotlari", unit: "kg", salePrice: "95000", unitCost: "78000", qty: "12", image: "/products/cheese.jpg" },
  { name: "Tuxum", category: "Sut mahsulotlari", unit: "pcs", salePrice: "1200", unitCost: "950", qty: "360", image: "/products/eggs.jpg" },
  { name: "Non", category: "Non mahsulotlari", unit: "pcs", salePrice: "5000", unitCost: "3500", qty: "87", image: "/products/bread.jpg" },
  { name: "Lavash", category: "Non mahsulotlari", unit: "pcs", salePrice: "4000", unitCost: "2800", qty: "50", image: "/products/lavash.jpg" },
  { name: "Kola 1.5 l", category: "Ichimliklar", unit: "pcs", salePrice: "12000", unitCost: "8500", qty: "74", image: "/products/cola.jpg" },
  { name: "Suv 1.5 l", category: "Ichimliklar", unit: "pcs", salePrice: "4000", unitCost: "2500", qty: "120" },
  { name: "Choy 100 g", category: "Ichimliklar", unit: "pcs", salePrice: "15000", unitCost: "11000", qty: "35", image: "/products/tea.jpg" },
  { name: "Guruch", category: "Quruq mahsulotlar", unit: "kg", salePrice: "14000", unitCost: "11000", qty: "125", image: "/products/rice.png" },
  { name: "Shakar", category: "Quruq mahsulotlar", unit: "kg", salePrice: "13000", unitCost: "10500", qty: "80", image: "/products/sugar.jpg" },
  { name: "Un 1-nav", category: "Quruq mahsulotlar", unit: "kg", salePrice: "7500", unitCost: "5800", qty: "200", image: "/products/flour.jpg" },
  { name: "Oʻsimlik yogʻi 1 l", category: "Quruq mahsulotlar", unit: "pcs", salePrice: "28000", unitCost: "23000", qty: "42", image: "/products/oil.jpg" },
  { name: "Makaron 400 g", category: "Quruq mahsulotlar", unit: "pcs", salePrice: "9000", unitCost: "6500", qty: "70" },
  { name: "Shokolad batonchik", category: "Shirinliklar", unit: "pcs", salePrice: "8000", unitCost: "5500", qty: "120", image: "/products/chocolate.jpg" },
  { name: "Kir kukuni 3 kg", category: "Maishiy tovarlar", unit: "pcs", salePrice: "72000", unitCost: "58000", qty: "28", image: "/products/detergent.jpg" },
  { name: "Sovun", category: "Maishiy tovarlar", unit: "pcs", salePrice: "6000", unitCost: "4000", qty: "45", image: "/products/soap.jpg" },
  { name: "Hojatxona qogʻozi 4 dona", category: "Maishiy tovarlar", unit: "pcs", salePrice: "18000", unitCost: "13500", qty: "64", image: "/products/tissue.jpg" },
];

// EAN-13 с контрольной цифрой: «20» + номер товара (10 цифр) + контрольная.
export function demoBarcode(index: number): string {
  const body = `20${String(index + 1).padStart(10, "0")}`;
  const sum = body.split("").reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return body + String((10 - (sum % 10)) % 10);
}
