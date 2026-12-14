import {
  ArrowDownToLine, BellRing, CalendarDays, ChartNoAxesCombined, Check, ChevronLeft, ChevronRight,
  CirclePlus, Eye, FileCheck2, FolderOpen, Globe2, LayoutDashboard, LogOut, MapPin, MessageSquareText,
  Menu, MoonStar, Pencil, ScanBarcode, Camera, Image, ReceiptText, RefreshCw, Route, Save, Search, Settings2, Sparkles, Sun, Trash2,
  Truck, UsersRound, WalletCards, X, Phone, TriangleAlert, Store,
} from "lucide-react";

const icons = {
  globe: Globe2, phone: Phone, alert: TriangleAlert, menu: Menu, edit: Pencil, scan: ScanBarcode, camera: Camera, image: Image, settings: Settings2, spark: Sparkles, sun: Sun, moon: MoonStar, search: Search, refresh: RefreshCw,
  calendar: CalendarDays, plus: CirclePlus, done: Check, close: X, invoice: ReceiptText, people: UsersRound,
  grid: LayoutDashboard, mapPin: MapPin, route: Route, bell: BellRing, message: MessageSquareText,
  view: Eye, download: ArrowDownToLine, save: Save, folder: FolderOpen, trash: Trash2, store: Store,
  logout: LogOut, left: ChevronLeft, right: ChevronRight, truck: Truck,
  sales: ChartNoAxesCombined, wallet: WalletCards, delivery: FileCheck2,
};

export function Icon({ name }: { name: keyof typeof icons }) {
  const Glyph = icons[name];
  return <Glyph className={`eva-icon eva-icon-${name}`} aria-hidden="true" strokeWidth={2} />;
}
