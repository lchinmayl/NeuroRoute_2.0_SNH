"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Bot,
  Check,
  ChevronDown,
  GitCompare,
  ImagePlus,
  MapPin,
  MessageCircle,
  Minus,
  PackageCheck,
  Plus,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { ProductVisual } from "@/components/ProductVisual";
import { RichText } from "@/components/RichText";
import type {
  CustomerRecord,
  InteractiveOption,
  ProductRecord,
  ProductVariantRecord,
  RouteRunResult,
} from "@/lib/types";

interface EnrichedCustomer extends CustomerRecord {
  orderCount?: number;
  hasConflict?: boolean;
}

interface CartItem {
  product: ProductRecord;
  variant: ProductVariantRecord;
  qty: number;
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  imagePreview?: string | null;
  runId?: string;
  handoffTriggered?: boolean;
  interactiveOptions?: InteractiveOption[];
  feedback?: { rating: number | null; resolved: boolean | null };
}

export default function NeuroShopStorefront() {
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [customers, setCustomers] = useState<EnrichedCustomer[]>([]);
  const [activePersona, setActivePersona] = useState<string>("maya-patel");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  // Storefront browsing state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [sortBy, setSortBy] = useState<"featured" | "price_asc" | "price_desc" | "rating">("featured");
  const [selectedVariantByProd, setSelectedVariantByProd] = useState<Record<string, string>>({});
  const [quickViewProduct, setQuickViewProduct] = useState<ProductRecord | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Shopping Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [storeToast, setStoreToast] = useState<string | null>(null);

  // Floating AI Shopping Assistant state
  const [chatOpen, setChatOpen] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const notify = (msg: string) => {
    setStoreToast(msg);
    setTimeout(() => setStoreToast(null), 3200);
  };

  useEffect(() => {
    fetch("/api/catalog")
      .then((r) => r.json())
      .then((cat) => {
        const prods: ProductRecord[] = cat.products || [];
        setProducts(prods);
        setCustomers(cat.customers || []);
        const initVars: Record<string, string> = {};
        for (const p of prods) {
          if (p.variants?.[0]) initVars[p.id] = p.variants[0].id;
        }
        setSelectedVariantByProd(initVars);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("neuroshop_cart_v1");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setCart(parsed);
      }
    } catch {
      // Ignore malformed stored cart
    } finally {
      setCartLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!cartLoaded) return;
    try {
      window.localStorage.setItem("neuroshop_cart_v1", JSON.stringify(cart));
    } catch {
      // Ignore storage quota issues
    }
  }, [cart, cartLoaded]);

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [turns, chatOpen]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of products) {
      counts.set(p.category, (counts.get(p.category) || 0) + 1);
    }
    return [
      { id: "all", label: "All Products", count: products.length },
      ...Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([id, count]) => ({ id, label: id, count })),
    ];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      const catMatch = selectedCategory === "all" || p.category === selectedCategory;
      const qMatch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q);
      return catMatch && qMatch;
    });

    if (sortBy === "price_asc") {
      return [...list].sort((a, b) => a.base_price_usd - b.base_price_usd);
    }
    if (sortBy === "price_desc") {
      return [...list].sort((a, b) => b.base_price_usd - a.base_price_usd);
    }
    if (sortBy === "rating") {
      return [...list].sort((a, b) => b.rating_avg - a.rating_avg);
    }
    return list;
  }, [products, selectedCategory, searchQuery, sortBy]);

  const slashQuery = useMemo(() => {
    const match = input.match(/\/([A-Za-z0-9\s-]*)$/);
    return match ? match[1].toLowerCase() : null;
  }, [input]);

  const slashSuggestions = useMemo(() => {
    if (slashQuery === null) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(slashQuery) || p.brand.toLowerCase().includes(slashQuery)
      )
      .slice(0, 5);
  }, [products, slashQuery]);

  const activeCustomer =
    customers.find((c) => c.external_key === activePersona) || {
      name: "Maya Patel",
      tier: "standard",
      external_key: "maya-patel",
    };

  const getActiveVariant = (p: ProductRecord): ProductVariantRecord => {
    const selectedId = selectedVariantByProd[p.id];
    return p.variants.find((v) => v.id === selectedId) || p.variants[0];
  };

  const addToCart = (product: ProductRecord, variant?: ProductVariantRecord) => {
    const v = variant || getActiveVariant(product);
    if (!v) return;
    setCart((prev) => {
      const existing = prev.find((i) => i.variant.id === v.id);
      if (existing) {
        return prev.map((i) => (i.variant.id === v.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, { product, variant: v, qty: 1 }];
    });
    notify(`Added ${product.name} to cart`);
  };

  const updateCartQty = (variantId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) => (i.variant.id === variantId ? { ...i, qty: i.qty + delta } : i))
        .filter((i) => i.qty > 0)
    );
  };

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  const cartTotal = cart.reduce((s, i) => s + i.variant.price_usd * i.qty, 0);

  const toggleCompare = (productId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(productId)) return prev.filter((id) => id !== productId);
      if (prev.length >= 2) return [prev[1], productId];
      return [...prev, productId];
    });
  };

  const openAssistantWithPrompt = (promptText: string, autoSend = false) => {
    setChatOpen(true);
    if (autoSend) {
      sendMessage(promptText);
    } else {
      setInput(promptText);
    }
  };

  const compareSelectedWithAI = () => {
    const items = compareIds
      .map((id) => products.find((p) => p.id === id))
      .filter(Boolean) as ProductRecord[];
    if (items.length < 2) return;
    openAssistantWithPrompt(`Compare /${items[0].name} and /${items[1].name}`, true);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setImageBase64(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const sendMessage = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? input).trim();
    if (!promptText || isSending) return;

    if (!overridePrompt) setInput("");
    const attachedImg = overridePrompt ? null : imageBase64;
    if (!overridePrompt) setImageBase64(null);

    const historyPayload = turns.slice(-6).map((t) => ({ role: t.role, content: t.text }));

    setTurns((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text: promptText, imagePreview: attachedImg },
    ]);
    setIsSending(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: promptText,
          customerKey: activePersona,
          imageBase64: attachedImg,
          history: historyPayload,
          cartItems: cart.map((i) => ({
            productId: i.product.id,
            productName: i.product.name,
            variantName: i.variant.variant_name,
            sku: i.variant.sku,
            priceUsd: i.variant.price_usd,
            quantity: i.qty,
          })),
        }),
      });
      const data: RouteRunResult & { error?: string } = await res.json();
      if (!res.ok) throw new Error(data.error || "Request failed");

      setTurns((prev) => [
        ...prev,
        {
          id: `a-${data.runId}`,
          role: "assistant",
          text: data.assistantResponse,
          runId: data.runId,
          handoffTriggered: data.humanHandoffTriggered,
          interactiveOptions: data.interactiveOptions,
          feedback: { rating: null, resolved: null },
        },
      ]);
    } catch {
      setTurns((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          text: "Sorry, I had trouble checking that right now. Please try again.",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const submitFeedback = async (
    turnId: string,
    routeRunId: string,
    rating: number,
    resolved: boolean
  ) => {
    setTurns((prev) =>
      prev.map((t) => (t.id === turnId ? { ...t, feedback: { rating, resolved } } : t))
    );
    await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ routeRunId, rating, resolved }),
    }).catch(() => {});
  };

  return (
    <div className="min-h-screen bg-[#F1F3F6] text-slate-900 flex flex-col">
      {/* Amazon / Flipkart Style Top Header */}
      <header className="sticky top-0 z-30 bg-[#131921] text-white shadow-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-2.5">
          {/* Brand Logo */}
          <Link href="/" className="flex items-center gap-2 pr-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF9900] text-slate-950 font-black text-base">
              N
            </div>
            <div className="leading-tight">
              <div className="text-sm font-bold tracking-tight text-white">NeuroShop</div>
              <div className="text-[10px] text-amber-300 font-medium">Tech & Creator Mall</div>
            </div>
          </Link>

          {/* Delivery / Shopper Account Switcher */}
          <div className="relative">
            <button
              onClick={() => setAccountMenuOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-white/10 cursor-pointer"
            >
              <MapPin className="h-4 w-4 text-amber-400 shrink-0" />
              <div className="leading-tight">
                <div className="text-[10px] text-slate-300">Shopper Account</div>
                <div className="font-semibold text-white flex items-center gap-1">
                  {activeCustomer.name}
                  <ChevronDown className="h-3 w-3 text-slate-300" />
                </div>
              </div>
            </button>

            {accountMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-64 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-900 shadow-2xl z-40">
                <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-500">
                  Switch Demo Shopper
                </div>
                {(customers.length > 0
                  ? customers
                  : [
                      { id: "1", external_key: "maya-patel", name: "Maya Patel", tier: "standard", email: "", preferences: {} },
                      { id: "2", external_key: "rohan-verma", name: "Rohan Verma", tier: "creator_pro", email: "", preferences: {} },
                      { id: "3", external_key: "ananya-sharma", name: "Ananya Sharma", tier: "vip", email: "", preferences: {} },
                    ]
                ).map((c) => (
                  <button
                    key={c.external_key}
                    onClick={() => {
                      setActivePersona(c.external_key);
                      setAccountMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs cursor-pointer ${
                      activePersona === c.external_key
                        ? "bg-blue-50 text-blue-700 font-semibold"
                        : "hover:bg-slate-100 text-slate-700"
                    }`}
                  >
                    <span>{c.name}</span>
                    <span className="text-[10px] capitalize rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                      {c.tier.replace("_", " ")}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Central Amazon/Flipkart Search Bar */}
          <div className="flex flex-1 min-w-[220px] items-center overflow-hidden rounded-lg bg-white text-slate-900 shadow-xs focus-within:ring-2 focus-within:ring-[#FF9900]">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search for laptops, RTX 5090, monitors, headphones..."
              className="flex-1 px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="px-2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              className="bg-[#FEBD69] hover:bg-[#F3A847] px-3.5 py-2 text-slate-900 cursor-pointer"
              aria-label="Search"
            >
              <Search className="h-4 w-4" />
            </button>
          </div>

          {/* Header Right Actions */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => openAssistantWithPrompt("Where is my order?", true)}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-white/10 cursor-pointer"
            >
              <PackageCheck className="h-4 w-4 text-amber-400" />
              Orders & Support
            </button>

            <button
              onClick={() => setCartOpen(true)}
              className="relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
            >
              <ShoppingCart className="h-4 w-4 text-[#FF9900]" />
              <span>Cart</span>
              {cartCount > 0 && (
                <span className="rounded-full bg-[#FF9900] px-1.5 py-0.2 text-[11px] font-bold text-slate-950">
                  {cartCount}
                </span>
              )}
            </button>

            <Link
              href="/admin"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Admin
            </Link>
          </div>
        </div>

        {/* Secondary Category Strip */}
        <div className="bg-[#232F3E] border-t border-slate-700/60">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-1 px-4 py-2 text-xs">
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                  selectedCategory === cat.id
                    ? "bg-white text-slate-900 font-semibold"
                    : "text-slate-200 hover:bg-white/10"
                }`}
              >
                {cat.label === "gpus" ? "GPUs" : cat.label.charAt(0).toUpperCase() + cat.label.slice(1)} ({cat.count})
              </button>
            ))}
          </div>
        </div>
      </header>

      {storeToast && (
        <div className="fixed top-28 right-5 z-50 rounded-xl bg-slate-900 text-white px-4 py-2.5 text-xs font-medium shadow-xl flex items-center gap-2">
          <Check className="h-4 w-4 text-emerald-400" />
          {storeToast}
        </div>
      )}

      {/* Main E-Commerce Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 space-y-5">
        {/* Clean Retail Hero Banner */}
        <section className="rounded-2xl bg-gradient-to-r from-[#2874F0] via-[#1D5FD6] to-[#1649A8] p-6 text-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl space-y-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-0.5 text-[11px] font-semibold">
                <Truck className="h-3.5 w-3.5 text-amber-300" />
                Free Express Shipping · 30-Day Hassle-Free Returns
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Creator Laptops, RTX 5090 GPUs & Studio Gear
              </h1>
              <p className="text-sm text-blue-100">
                Compare specs, check software compatibility like Blender or local LLMs, or track your
                orders anytime with our built-in shopping assistant.
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                onClick={() => setChatOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#FF9900] hover:bg-[#F3A847] px-4 py-2.5 text-xs font-bold text-slate-950 shadow-sm cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                Ask Shopping Assistant
              </button>
              <button
                onClick={() => setSelectedCategory("laptops")}
                className="rounded-xl bg-white/15 hover:bg-white/25 px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
              >
                Shop Laptops
              </button>
            </div>
          </div>
        </section>

        {/* Results Bar + Sort + Compare Pill */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 border border-slate-200/90 shadow-2xs">
          <div className="text-xs text-slate-600">
            Showing <strong className="text-slate-900">{filteredProducts.length}</strong> of{" "}
            {products.length} products
            {selectedCategory !== "all" && (
              <span className="ml-1 capitalize text-blue-600 font-medium">
                in {selectedCategory}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {compareIds.length > 0 && (
              <div className="flex items-center gap-2 rounded-lg bg-blue-50 border border-blue-200 px-3 py-1 text-xs text-blue-800">
                <span>{compareIds.length}/2 selected</span>
                {compareIds.length === 2 && (
                  <button
                    onClick={compareSelectedWithAI}
                    className="rounded-md bg-[#2874F0] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Compare with AI
                  </button>
                )}
                <button
                  onClick={() => setCompareIds([])}
                  className="text-blue-500 hover:text-blue-800 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span>Sort:</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 outline-none"
              >
                <option value="featured">Featured</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="rating">Customer Rating</option>
              </select>
            </label>
          </div>
        </div>

        {/* Amazon / Flipkart Style Product Grid */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredProducts.map((product) => {
            const activeVar = getActiveVariant(product);
            const isCompared = compareIds.includes(product.id);
            const totalStock = product.variants.reduce((s, v) => s + v.stock_qty, 0);

            return (
              <div
                key={product.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:shadow-md hover:border-slate-300"
              >
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setQuickViewProduct(product)}
                    className="block w-full text-left cursor-pointer"
                  >
                    <ProductVisual
                      category={product.category}
                      name={product.name}
                      brand={product.brand}
                    />
                  </button>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                        {product.rating_avg.toFixed(1)}
                        <Star className="h-2.5 w-2.5 fill-white" />
                      </span>
                      <span className="text-[11px] text-slate-500">
                        ({product.review_count.toLocaleString()} reviews)
                      </span>
                      <span
                        className={`ml-auto text-[11px] font-medium ${
                          totalStock <= 5 ? "text-amber-600" : "text-emerald-700"
                        }`}
                      >
                        {totalStock <= 5 ? `Only ${totalStock} left` : "In Stock"}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setQuickViewProduct(product)}
                      className="mt-1.5 block text-left text-sm font-semibold text-slate-900 hover:text-[#2874F0] cursor-pointer line-clamp-1"
                    >
                      {product.name}
                    </button>

                    <p className="mt-1 text-xs text-slate-500 line-clamp-2">
                      {product.description}
                    </p>
                  </div>

                  {/* Variant Pills */}
                  {product.variants.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {product.variants.map((v) => {
                        const selected = activeVar?.id === v.id;
                        const shortLabel = v.variant_name.split("(")[0].trim();
                        return (
                          <button
                            key={v.id}
                            onClick={() =>
                              setSelectedVariantByProd((prev) => ({
                                ...prev,
                                [product.id]: v.id,
                              }))
                            }
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition cursor-pointer ${
                              selected
                                ? "border-[#2874F0] bg-blue-50 text-[#2874F0]"
                                : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                            }`}
                          >
                            {shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Price + Actions */}
                <div className="mt-4 pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="flex items-baseline justify-between">
                    <div className="text-lg font-bold text-slate-950">
                      ${(activeVar?.price_usd ?? product.base_price_usd).toLocaleString()}
                    </div>
                    <span className="text-[11px] text-emerald-700 font-medium">
                      Free Delivery
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <button
                      onClick={() => addToCart(product, activeVar)}
                      className="flex-1 rounded-xl bg-[#FFD814] hover:bg-[#F7CA00] border border-[#FCD200] py-2 text-xs font-semibold text-slate-950 transition cursor-pointer"
                    >
                      Add to Cart
                    </button>
                    <button
                      onClick={() =>
                        openAssistantWithPrompt(`Tell me about /${product.name}`, true)
                      }
                      title="Ask AI about this product"
                      className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 px-2.5 py-2 text-xs font-semibold text-[#2874F0] cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Ask AI
                    </button>
                    <button
                      onClick={() => toggleCompare(product.id)}
                      title="Compare"
                      className={`rounded-xl border px-2.5 py-2 text-xs cursor-pointer ${
                        isCompared
                          ? "border-[#2874F0] bg-[#2874F0] text-white"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <GitCompare className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      </main>

      {/* Product Quick-View Modal */}
      {quickViewProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-[#2874F0]">
                  {quickViewProduct.brand} · {quickViewProduct.category}
                </span>
                <h2 className="mt-0.5 text-xl font-bold text-slate-950">
                  {quickViewProduct.name}
                </h2>
              </div>
              <button
                onClick={() => setQuickViewProduct(null)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <ProductVisual
                category={quickViewProduct.category}
                name={quickViewProduct.name}
                brand={quickViewProduct.brand}
              />
              <div className="space-y-3">
                <div className="text-2xl font-bold text-slate-950">
                  ${getActiveVariant(quickViewProduct)?.price_usd.toLocaleString()}
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  {quickViewProduct.description}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
                  <ShieldCheck className="h-4 w-4" />
                  30-Day Return Guarantee
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    onClick={() => {
                      addToCart(quickViewProduct);
                      setQuickViewProduct(null);
                    }}
                    className="flex-1 rounded-xl bg-[#FFD814] hover:bg-[#F7CA00] py-2.5 text-xs font-bold text-slate-950 cursor-pointer"
                  >
                    Add to Cart
                  </button>
                  <button
                    onClick={() => {
                      const name = quickViewProduct.name;
                      setQuickViewProduct(null);
                      openAssistantWithPrompt(
                        `Is /${name} right for my workflow and budget?`,
                        true
                      );
                    }}
                    className="flex-1 rounded-xl bg-[#2874F0] hover:bg-blue-700 py-2.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    Ask AI Expert
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-900">Specifications & Reviews</div>
              <div className="grid grid-cols-2 gap-2 text-slate-600">
                {Object.entries(quickViewProduct.specs || {}).map(([k, val]) => (
                  <div key={k}>
                    <span className="font-medium capitalize text-slate-800">
                      {k.replace(/_/g, " ")}:
                    </span>{" "}
                    {Array.isArray(val) ? val.join(", ") : String(val)}
                  </div>
                ))}
              </div>
              {quickViewProduct.review_summary && (
                <p className="pt-2 border-t border-slate-200 text-slate-600">
                  <strong>Buyer Summary:</strong> {quickViewProduct.review_summary}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Shopping Cart Slide-Over Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-md flex-col bg-white text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 p-4">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <ShoppingCart className="h-5 w-5 text-[#2874F0]" />
                <span>Shopping Cart ({cartCount})</span>
              </div>
              <button
                onClick={() => setCartOpen(false)}
                className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {cart.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  Your cart is empty. Browse laptops, monitors, or accessories to add items.
                </div>
              ) : (
                cart.map((item) => (
                  <div
                    key={item.variant.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {item.product.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {item.variant.variant_name}
                      </div>
                      <div className="mt-1 text-xs font-bold text-slate-900">
                        ${(item.variant.price_usd * item.qty).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => updateCartQty(item.variant.id, -1)}
                        className="rounded-md border border-slate-200 p-1 hover:bg-slate-100 cursor-pointer"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-6 text-center text-xs font-semibold">{item.qty}</span>
                      <button
                        onClick={() => updateCartQty(item.variant.id, 1)}
                        className="rounded-md border border-slate-200 p-1 hover:bg-slate-100 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {cart.length > 0 && (
              <div className="border-t border-slate-200 p-4 space-y-3 bg-slate-50">
                <div className="flex items-center justify-between text-sm font-bold text-slate-900">
                  <span>Subtotal</span>
                  <span>${cartTotal.toLocaleString()}</span>
                </div>
                <button
                  onClick={() => {
                    setCart([]);
                    setCartOpen(false);
                    notify("Order placed! You can track it anytime in Orders & Support.");
                  }}
                  className="w-full rounded-xl bg-[#FF9900] hover:bg-[#F3A847] py-2.5 text-xs font-bold text-slate-950 cursor-pointer"
                >
                  Proceed to Checkout
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating Agentic AI Shopping Assistant Pill (Closed by default so store shines!) */}
      {!chatOpen && (
        <button
          onClick={() => setChatOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 rounded-full bg-[#2874F0] hover:bg-blue-700 px-5 py-3 text-xs font-semibold text-white shadow-2xl transition cursor-pointer"
        >
          <MessageCircle className="h-4 w-4 text-[#FF9900]" />
          <span>Need help? Ask Shopping AI</span>
        </button>
      )}

      {/* Floating AI Shopping Assistant Slide-Up Drawer */}
      {chatOpen && (
        <div className="fixed bottom-4 right-4 z-50 flex h-[560px] max-h-[85vh] w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl">
          {/* Assistant Header */}
          <div className="flex items-center justify-between bg-[#131921] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FF9900] text-slate-950">
                <Bot className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold">NeuroShop Shopping Assistant</div>
                <div className="text-[10px] text-slate-300">
                  Helping {activeCustomer.name} · Specs, Comparisons & Orders
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {turns.length > 0 && (
                <button
                  onClick={() => setTurns([])}
                  title="Clear chat"
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={() => setChatOpen(false)}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Chat Body */}
          <div className="flex-1 overflow-y-auto bg-[#F8FAFC] p-3.5 space-y-3">
            {turns.length === 0 ? (
              <div className="space-y-3 pt-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700 shadow-2xs">
                  Hi <strong>{activeCustomer.name.split(" ")[0]}</strong>! Ask me to check specs,
                  compare any two items, verify Blender/AI compatibility, or check your order status.
                </div>
                <div className="space-y-1.5">
                  {[
                    "Where is my order?",
                    "Show product options and past conversations",
                    "What is in my cart?",
                    "Compare /ASUS ROG Strix G16 and /MacBook Pro 14 M4 Pro",
                  ].map((q) => (
                    <button
                      key={q}
                      onClick={() => sendMessage(q)}
                      className="block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-[#2874F0] hover:border-blue-300 hover:bg-blue-50/50 cursor-pointer"
                    >
                      {q.replace(/\//g, "")}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex ${turn.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div className="max-w-[88%] space-y-1.5">
                    <div
                      className={`rounded-2xl px-3.5 py-2.5 text-xs ${
                        turn.role === "user"
                          ? "bg-[#2874F0] text-white"
                          : "border border-slate-200 bg-white text-slate-800 shadow-2xs"
                      }`}
                    >
                      {turn.imagePreview && (
                        <img
                          src={turn.imagePreview}
                          alt="Uploaded"
                          className="mb-2 max-h-32 rounded-lg object-contain"
                        />
                      )}
                      {turn.role === "assistant" ? (
                        <RichText text={turn.text} theme="light" />
                      ) : (
                        <div className="whitespace-pre-wrap">{turn.text}</div>
                      )}

                      {turn.role === "assistant" &&
                        turn.interactiveOptions &&
                        turn.interactiveOptions.length > 0 && (
                          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5">
                            {turn.interactiveOptions.map((opt) => (
                              <button
                                key={opt.id}
                                onClick={() => sendMessage(opt.promptToSend)}
                                disabled={isSending}
                                className="flex w-full items-start justify-between gap-2 rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-left transition hover:border-blue-400 hover:bg-blue-50/70 disabled:opacity-50 cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="text-[11px] font-bold text-slate-900 truncate">
                                    {opt.label}
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {opt.subtitle}
                                  </div>
                                </div>
                                {opt.badge && (
                                  <span
                                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                                      opt.badgeTone === "rose"
                                        ? "bg-rose-100 text-rose-800"
                                        : opt.badgeTone === "amber"
                                          ? "bg-amber-100 text-amber-800"
                                          : opt.badgeTone === "emerald"
                                            ? "bg-emerald-100 text-emerald-800"
                                            : "bg-blue-100 text-blue-800"
                                    }`}
                                  >
                                    {opt.badge}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>

                    {turn.role === "assistant" && turn.runId && (
                      <div className="flex items-center gap-2 pl-1">
                        {turn.handoffTriggered && (
                          <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                            Escalated to human specialist
                          </span>
                        )}
                        <span className="text-[10px] text-slate-400">Helpful?</span>
                        <button
                          onClick={() => submitFeedback(turn.id, turn.runId!, 5, true)}
                          className={`rounded-full p-1 cursor-pointer ${
                            turn.feedback?.rating === 5
                              ? "text-emerald-600 bg-emerald-50"
                              : "text-slate-400 hover:text-emerald-600"
                          }`}
                        >
                          <ThumbsUp className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => submitFeedback(turn.id, turn.runId!, 2, false)}
                          className={`rounded-full p-1 cursor-pointer ${
                            turn.feedback?.rating === 2
                              ? "text-rose-600 bg-rose-50"
                              : "text-slate-400 hover:text-rose-600"
                          }`}
                        >
                          <ThumbsDown className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}

            {isSending && (
              <div className="text-xs text-slate-500 pl-1">Checking catalog & orders...</div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Composer */}
          <div className="relative border-t border-slate-200 bg-white p-2.5">
            {slashSuggestions.length > 0 && (
              <div className="absolute bottom-full left-2 right-2 mb-1.5 rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                {slashSuggestions.map((p) => (
                  <button
                    key={p.id}
                    onClick={() =>
                      setInput((prev) => prev.replace(/\/([A-Za-z0-9\s-]*)$/, `/${p.name} `))
                    }
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-blue-50 cursor-pointer"
                  >
                    <span className="font-medium text-slate-900">{p.name}</span>
                    <span className="text-emerald-700 font-semibold">${p.base_price_usd}</span>
                  </button>
                ))}
              </div>
            )}

            {imageBase64 && (
              <div className="mb-1.5 flex items-center justify-between rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] text-blue-700">
                <span>Photo attached</span>
                <button
                  onClick={() => setImageBase64(null)}
                  className="text-blue-500 hover:text-blue-800 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Upload a photo"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#2874F0] cursor-pointer"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Ask anything... (type / to tag a product)"
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#2874F0]"
              />
              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={isSending || !input.trim()}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#2874F0] text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
