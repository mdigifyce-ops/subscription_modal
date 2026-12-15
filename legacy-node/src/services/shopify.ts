// All Shopify Admin API calls live in this file, so moving into a Shopify app later only touches here.
import { env } from '../config/env';
import type { ShippingAddress } from '../db/entities';

const endpoint = `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/${env.SHOPIFY_API_VERSION}/graphql.json`;

interface UserError {
  field?: string[] | null;
  message: string;
}

export class ShopifyError extends Error {}

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': env.SHOPIFY_ADMIN_TOKEN
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000)
  });

  if (!response.ok) {
    throw new ShopifyError(`Shopify API returned HTTP ${response.status}: ${await response.text()}`);
  }

  const body = (await response.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length) {
    throw new ShopifyError(`Shopify API error: ${body.errors.map((e) => e.message).join('; ')}`);
  }
  if (!body.data) {
    throw new ShopifyError('Shopify API returned no data');
  }
  return body.data;
}

function assertNoUserErrors(action: string, errors: UserError[]): void {
  if (errors.length) {
    const details = errors.map((e) => (e.field?.length ? `${e.field.join('.')}: ${e.message}` : e.message));
    throw new ShopifyError(`${action} failed: ${details.join('; ')}`);
  }
}

/** Accepts a numeric variant id or a full gid://shopify/ProductVariant/... id. */
export function toVariantGid(variantId: string): string {
  return variantId.startsWith('gid://') ? variantId : `gid://shopify/ProductVariant/${variantId}`;
}

function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
}

export interface Variant {
  id: string;
  title: string;
  productTitle: string;
  /** Price in the shop currency, as a decimal string such as "499.00". */
  price: string;
  availableForSale: boolean;
}

export async function getVariant(variantId: string): Promise<Variant | null> {
  const data = await graphql<{
    productVariant: {
      id: string;
      title: string;
      price: string;
      availableForSale: boolean;
      product: { title: string };
    } | null;
  }>(
    `query Variant($id: ID!) {
      productVariant(id: $id) { id title price availableForSale product { title } }
    }`,
    { id: toVariantGid(variantId) }
  );

  const v = data.productVariant;
  return v
    ? { id: v.id, title: v.title, productTitle: v.product.title, price: v.price, availableForSale: v.availableForSale }
    : null;
}

export async function findOrCreateCustomer(input: { email: string; name: string; phone: string }): Promise<string> {
  const found = await graphql<{ customers: { nodes: { id: string }[] } }>(
    `query FindCustomer($query: String!) {
      customers(first: 1, query: $query) { nodes { id } }
    }`,
    { query: `email:"${input.email.replace(/"/g, '')}"` }
  );
  const existing = found.customers.nodes[0];
  if (existing) return existing.id;

  const created = await graphql<{
    customerCreate: { customer: { id: string } | null; userErrors: UserError[] };
  }>(
    `mutation CreateCustomer($input: CustomerInput!) {
      customerCreate(input: $input) { customer { id } userErrors { field message } }
    }`,
    { input: { email: input.email, phone: input.phone, ...splitName(input.name) } }
  );
  assertNoUserErrors('customerCreate', created.customerCreate.userErrors);
  if (!created.customerCreate.customer) throw new ShopifyError('customerCreate returned no customer');
  return created.customerCreate.customer.id;
}

export interface PaidOrderInput {
  customerId: string;
  email: string;
  name: string;
  phone: string;
  variantId: string;
  shippingAddress: ShippingAddress;
  amountPaise: number;
  razorpayPaymentId: string;
  razorpaySubscriptionId: string;
}

/** Creates an already-paid order for one subscription charge. */
export async function createPaidOrder(input: PaidOrderInput): Promise<{ id: string; name: string }> {
  const person = splitName(input.name);
  const data = await graphql<{
    orderCreate: { order: { id: string; name: string } | null; userErrors: UserError[] };
  }>(
    `mutation CreateOrder($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
      orderCreate(order: $order, options: $options) {
        order { id name }
        userErrors { field message }
      }
    }`,
    {
      order: {
        customer: { toAssociate: { id: input.customerId } },
        email: input.email,
        phone: input.phone,
        lineItems: [{ variantId: toVariantGid(input.variantId), quantity: 1 }],
        shippingAddress: { ...input.shippingAddress, ...person, phone: input.phone },
        billingAddress: { ...input.shippingAddress, ...person, phone: input.phone },
        financialStatus: 'PAID',
        transactions: [
          {
            kind: 'SALE',
            status: 'SUCCESS',
            gateway: 'Razorpay',
            amountSet: { shopMoney: { amount: (input.amountPaise / 100).toFixed(2), currencyCode: 'INR' } }
          }
        ],
        tags: ['subscription', 'razorpay'],
        note: `Razorpay subscription ${input.razorpaySubscriptionId}, payment ${input.razorpayPaymentId}`
      },
      options: { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY', sendReceipt: false }
    }
  );

  assertNoUserErrors('orderCreate', data.orderCreate.userErrors);
  if (!data.orderCreate.order) throw new ShopifyError('orderCreate returned no order');
  return data.orderCreate.order;
}
