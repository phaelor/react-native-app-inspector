const BASE_URL = 'https://dummyjson.com';

export const PAGE_SIZE = 20;

const SUMMARY_FIELDS =
  'title,price,discountPercentage,rating,thumbnail,brand,category';

export interface ProductSummary {
  id: number;
  title: string;
  price: number;
  discountPercentage: number;
  rating: number;
  thumbnail: string;
  brand: string | null;
  category: string;
}

export interface Review {
  rating: number;
  comment: string;
  date: string;
  reviewerName: string;
}

export interface Product extends ProductSummary {
  description: string;
  stock: number;
  availabilityStatus: string;
  sku: string;
  shippingInformation: string;
  warrantyInformation: string;
  returnPolicy: string;
  images: string[];
  reviews: Review[];
}

export interface Category {
  slug: string;
  name: string;
}

export interface ProductPage {
  items: ProductSummary[];
  total: number;
}

export interface ProductQuery {
  search: string;
  category: string | null;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseSummary(raw: unknown): ProductSummary | null {
  if (!isObject(raw) || typeof raw.id !== 'number' || !str(raw.title)) {
    return null;
  }
  return {
    id: raw.id,
    title: str(raw.title),
    price: num(raw.price),
    discountPercentage: num(raw.discountPercentage),
    rating: num(raw.rating),
    thumbnail: str(raw.thumbnail),
    brand: str(raw.brand) || null,
    category: str(raw.category),
  };
}

function parseReview(raw: unknown): Review | null {
  if (!isObject(raw) || !str(raw.comment)) {
    return null;
  }
  return {
    rating: num(raw.rating),
    comment: str(raw.comment),
    date: str(raw.date),
    reviewerName: str(raw.reviewerName, 'Anonymous'),
  };
}

function present<T>(value: T | null): value is T {
  return value !== null;
}

async function getBody(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    signal,
    headers: {Accept: 'application/json'},
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return response.json();
}

async function getJson(path: string, signal?: AbortSignal): Promise<Json> {
  const body = await getBody(path, signal);
  if (!isObject(body)) {
    throw new Error('Unexpected response');
  }
  return body;
}

export async function fetchProducts(
  query: ProductQuery,
  skip: number,
  signal?: AbortSignal,
): Promise<ProductPage> {
  const search = query.search.trim();
  const paging = `limit=${PAGE_SIZE}&skip=${skip}&select=${SUMMARY_FIELDS}`;
  let path = `/products?${paging}`;
  if (search) {
    path = `/products/search?q=${encodeURIComponent(search)}&${paging}`;
  } else if (query.category) {
    path = `/products/category/${encodeURIComponent(query.category)}?${paging}`;
  }
  const body = await getJson(path, signal);
  const items = list(body.products).map(parseSummary).filter(present);
  return {
    items,
    total: typeof body.total === 'number' ? body.total : skip + items.length,
  };
}

export async function fetchCategories(
  signal?: AbortSignal,
): Promise<Category[]> {
  const body = await getBody('/products/categories', signal);
  return list(body)
    .map(raw =>
      isObject(raw) && str(raw.slug)
        ? {slug: str(raw.slug), name: str(raw.name, str(raw.slug))}
        : null,
    )
    .filter(present);
}

export async function fetchProduct(
  id: number,
  signal?: AbortSignal,
): Promise<Product> {
  const body = await getJson(`/products/${id}`, signal);
  const summary = parseSummary(body);
  if (!summary) {
    throw new Error('Unexpected response');
  }
  return {
    ...summary,
    description: str(body.description),
    stock: num(body.stock),
    availabilityStatus: str(body.availabilityStatus),
    sku: str(body.sku),
    shippingInformation: str(body.shippingInformation),
    warrantyInformation: str(body.warrantyInformation),
    returnPolicy: str(body.returnPolicy),
    images: list(body.images).filter(
      (url): url is string => typeof url === 'string' && url.length > 0,
    ),
    reviews: list(body.reviews).map(parseReview).filter(present),
  };
}

export async function fetchRelated(
  product: ProductSummary,
  signal?: AbortSignal,
): Promise<ProductSummary[]> {
  const body = await getJson(
    `/products/category/${encodeURIComponent(
      product.category,
    )}?limit=9&select=${SUMMARY_FIELDS}`,
    signal,
  );
  return list(body.products)
    .map(parseSummary)
    .filter(present)
    .filter(item => item.id !== product.id);
}

export function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

const MIN_SALE_PERCENT = 10;

export function salePercent(product: ProductSummary): number {
  const percent = Math.round(product.discountPercentage);
  return percent >= MIN_SALE_PERCENT ? percent : 0;
}

export function currentPrice(product: ProductSummary): number {
  return product.price * (1 - salePercent(product) / 100);
}

export function formatPrice(value: number): string {
  return `$${value.toFixed(2)}`;
}
