/**
 * The address select on the order pages (orders/[id] and orders/new).
 *
 * Its empty choice used to reach zod as NaN, which the edit page rejected
 * without showing anything: Update Order looked dead on an order with no
 * address. There is no DOM here, so each test renders the real page, keeps
 * what it handed to react-hook-form, and submits that through a real form
 * control with a stand-in for the <select>.
 */
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createFormControl, type FieldErrors, type FieldValues, type RegisterOptions, type Resolver, type UseFormProps } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CreateOrderPage from '@/app/(main)/(dashboard)/orders/new/page';
import OrderDetailPage from '@/app/(main)/(dashboard)/orders/[id]/page';

type Submit = (values: FieldValues) => Promise<void>;

const page = vi.hoisted(() => ({
    // What the page is shown.
    order: null as Record<string, unknown> | null,
    formValues: {} as Record<string, unknown>,
    errors: null as Record<string, unknown> | null,
    addresses: {} as { data?: Record<string, unknown>[]; isFetching: boolean; isError: boolean },
    isB2b: false,
    sizes: [] as Record<string, unknown>[],
    // What the page handed to react-hook-form.
    resolver: undefined as unknown,
    addressOptions: undefined as unknown,
    onSubmit: undefined as unknown,
    updateOrder: vi.fn(),
    debitWallet: vi.fn(),
    createOrder: vi.fn(),
    toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

vi.mock('react-hook-form', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-hook-form')>();
    return {
        ...actual,
        useForm: (props: UseFormProps) => {
            const form = actual.useForm({ ...props, defaultValues: { ...props.defaultValues, ...page.formValues } });
            page.resolver = props.resolver;
            return {
                ...form,
                register: (name: string, options?: RegisterOptions) => {
                    if (name === 'address_id') page.addressOptions = options;
                    return form.register(name, options);
                },
                handleSubmit: (onSubmit: Submit) => {
                    page.onSubmit = onSubmit;
                    return form.handleSubmit(onSubmit);
                },
                formState: { errors: page.errors ?? {} },
            };
        },
    };
});

vi.mock('sonner', () => ({ toast: page.toast }));
vi.mock('next/navigation', () => ({
    useParams: () => ({ id: '27486' }),
    useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
    useSearchParams: () => new URLSearchParams('user_id=501'),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
    ...await importOriginal<typeof import('@tanstack/react-query')>(),
    useQuery: () => ({ data: { is_b2b: page.isB2b }, isFetching: false, isError: false }),
}));
vi.mock('@/hooks/useData', () => ({
    useUsers: () => ({ data: [{ id: 501, name: 'Test Customer', phone: '9000000000', wallet_amount: 5000 }] }),
    useProducts: () => ({ data: [
        { id: 7, title: 'A2 Milk', price: 64, tax: 0, subscription: 1 },
        { id: 9, title: 'Full Moon Ghee', price: 900, tax: 0, subscription: 0 },
        { id: 11, title: 'A2 Paneer', price: 300, tax: 0, subscription: 0, product_type: 'variable' },
    ] }),
    useDrivers: () => ({ data: [] }),
    useAddTransaction: () => ({ mutateAsync: page.debitWallet }),
    useUserAddresses: () => page.addresses,
}));
vi.mock('@/hooks/useVariations', () => ({ useVariants: () => ({ data: page.sizes }) }));
vi.mock('@/hooks/useOrders', () => {
    const idle = () => ({ mutateAsync: vi.fn(), isPending: false });
    return {
        useOrder: () => ({ data: page.order, isLoading: false }),
        useOrderAssignment: () => ({ data: null }),
        useOrderTransactions: () => ({ data: [] }),
        useSubOrderDeliveries: () => ({ data: [] }),
        useUpdateOrder: () => ({ mutateAsync: page.updateOrder, isPending: false }),
        useAssignOrder: idle,
        useDeleteOrderAssignment: idle,
        useCreateOrder: () => ({ mutateAsync: page.createOrder, isPending: false }),
    };
});

const EMPTY_CHOICE = '>Select address</option>';
const EDIT_VALUES = { qty: 2, order_amount: 128, status: 1, order_status: 0, subscription_type: 3, start_date: '2026-12-13', end_date: '' };
const NEW_VALUES = { user_id: 501, product_id: 7, qty: 1, start_date: '2026-12-13', subscription_type: 3, status: 1, order_status: 0, order_type: 1 };

// A one-time product for a home customer with enough balance: Pay Now, so the
// wallet is debited unless something refuses the order first.
const PAY_NOW_VALUES = { ...NEW_VALUES, product_id: 9, subscription_type: 1 };

/** The same, for a product sold in sizes. */
const SIZED_VALUES = { ...PAY_NOW_VALUES, product_id: 11, address_id: 88 };
const SIZE_500G = { id: 5, slug: '500g', is_active: 1, regular_price: 450 };

const HOME = { id: 88, user_id: 501, flat_no: 'B-204', apartment_name: 'Green Heights', is_deleted: 0 };
const DELETED = { id: 77, user_id: 501, flat_no: 'A-101', apartment_name: 'Old Towers', is_deleted: 1 };
const loaded = (...data: Record<string, unknown>[]) => ({ data, isFetching: false, isError: false });

const render = (Page: ComponentType): string => renderToStaticMarkup(createElement(Page));

/**
 * Submits what the last rendered page registered, with the address select on
 * `selected`. Leave `selected` out when the page shows no address select: the
 * form then submits whatever `values` still holds.
 */
async function submitWithAddress(values: FieldValues, selected?: string): Promise<FieldErrors> {
    let errors: FieldErrors = {};
    const form = createFormControl({
        resolver: page.resolver as Resolver, defaultValues: values, shouldFocusError: false,
    });
    if (selected !== undefined) {
        const field = form.register('address_id', page.addressOptions as RegisterOptions);
        field.ref({ name: 'address_id', type: 'select-one', value: selected });
    }
    await form.handleSubmit(page.onSubmit as Submit, (invalid) => { errors = invalid; })();
    return errors;
}

/** The request body as axios sends it: undefined keys are gone. */
const sentBody = (): Record<string, unknown> => JSON.parse(JSON.stringify(page.updateOrder.mock.calls[0][0]));

beforeEach(() => {
    page.order = { ...EDIT_VALUES, id: 27486, user_id: 501, address_id: null };
    page.formValues = {};
    page.errors = null;
    page.addresses = loaded(HOME);
    page.isB2b = false;
    page.sizes = [];
    page.updateOrder.mockReset();
    page.debitWallet.mockReset().mockResolvedValue({ id: 900 });
    page.createOrder.mockReset().mockResolvedValue({ id: 27500 });
    Object.values(page.toast).forEach((toast) => toast.mockReset());
});

describe('order edit page', () => {
    it('saves the other fields, and sends no address_id, when the order has no address', async () => {
        expect(render(OrderDetailPage)).toContain(EMPTY_CHOICE);
        expect(await submitWithAddress({ ...EDIT_VALUES, qty: 3 }, '')).toEqual({});
        expect(page.updateOrder).toHaveBeenCalledTimes(1);
        expect(sentBody()).toMatchObject({ id: 27486, qty: 3 });
        expect(sentBody()).not.toHaveProperty('address_id');
    });

    it('sends the picked address as a number', async () => {
        render(OrderDetailPage);
        expect(await submitWithAddress(EDIT_VALUES, '88')).toEqual({});
        expect(sentBody()).toMatchObject({ address_id: 88 });
    });

    // update_order keeps the stored address when address_id is absent, so an
    // empty choice here would report "Order updated" and change nothing.
    it('offers no empty choice when the order already has an address', () => {
        page.order = { ...page.order, address_id: 88 };
        const html = render(OrderDetailPage);
        expect(html).toContain('Green Heights');
        expect(html).not.toContain(EMPTY_CHOICE);
    });

    it('shows the address error', () => {
        page.errors = { address_id: { type: 'invalid_type', message: 'Address problem' } };
        expect(render(OrderDetailPage)).toContain('Address problem');
    });
});

describe('new order page', () => {
    it('shows a readable error under the address when the empty choice is refused', async () => {
        page.formValues = NEW_VALUES;
        expect(render(CreateOrderPage)).toContain(EMPTY_CHOICE);
        const errors = await submitWithAddress(NEW_VALUES, '');
        expect(errors.address_id?.message).toBe('Select an address');
        page.errors = errors;
        expect(render(CreateOrderPage)).toContain('Select an address');
    });

    /** Renders the page for `values`, submits it, and returns the toasts shown. */
    async function submitNewOrder(values: FieldValues, selected?: string): Promise<{ error: string[]; info: string[] }> {
        page.formValues = values;
        render(CreateOrderPage);
        expect(await submitWithAddress(values, selected)).toEqual({});
        return {
            error: page.toast.error.mock.calls.map(([message]) => String(message)),
            info: page.toast.info.mock.calls.map(([message]) => String(message)),
        };
    }

    function expectNothingCharged(): void {
        expect(page.debitWallet).not.toHaveBeenCalled();
        expect(page.createOrder).not.toHaveBeenCalled();
    }

    it('debits the wallet and then creates the order when the address is valid', async () => {
        expect(await submitNewOrder(PAY_NOW_VALUES, '88')).toEqual({ error: [], info: [] });
        expect(page.debitWallet).toHaveBeenCalledTimes(1);
        expect(page.debitWallet.mock.calls[0][0]).toMatchObject({ user_id: 501, amount: 900, type: 2 });
        expect(page.createOrder).toHaveBeenCalledTimes(1);
        expect(page.createOrder.mock.calls[0][0]).toMatchObject({ user_id: 501, address_id: 88, order_type: 3, trasation_id: 900 });
        expect(page.debitWallet.mock.invocationCallOrder[0]).toBeLessThan(page.createOrder.mock.invocationCallOrder[0]);
    });

    it.each([
        ['no addresses', loaded()],
        ['only deleted addresses', loaded(DELETED)],
    ])('refuses before any debit when the customer has %s', async (_case, addresses) => {
        page.addresses = addresses;
        const { error } = await submitNewOrder(PAY_NOW_VALUES);
        expect(error).toEqual([expect.stringContaining('no saved address')]);
        expectNothingCharged();
    });

    it.each([
        ['for the first time', undefined],
        ['again, with an older copy on screen', [HOME]],
    ])('asks to wait while the addresses are being fetched %s', async (_case, data) => {
        page.addresses = { data, isFetching: true, isError: false };
        const { error, info } = await submitNewOrder({ ...PAY_NOW_VALUES, address_id: 88 });
        expect(error).toEqual([]);
        expect(info).toEqual([expect.stringContaining('try again in a moment')]);
        expectNothingCharged();
    });

    it.each([
        ['the fetch failed', { data: undefined, isFetching: false, isError: true }],
        // What react-query reports while the browser is offline.
        ['the fetch never ran', { data: undefined, isFetching: false, isError: false }],
    ])('does not call it a missing address when %s', async (_case, addresses) => {
        page.addresses = addresses;
        const { error } = await submitNewOrder(PAY_NOW_VALUES);
        expect(error).toEqual([expect.stringContaining('Reload and try again')]);
        expect(error[0]).not.toContain('no saved address');
        expectNothingCharged();
    });

    // 99 is what the form still holds after Change and picking customer 501.
    it.each([
        ["another customer's address", { ...PAY_NOW_VALUES, address_id: 99 }, [HOME]],
        ['a deleted address', { ...PAY_NOW_VALUES, address_id: 77 }, [HOME, DELETED]],
        ['no address picked', PAY_NOW_VALUES, [HOME]],
    ])('refuses before any debit with %s', async (_case, values, addresses) => {
        page.addresses = loaded(...addresses);
        const { error } = await submitNewOrder(values);
        expect(error).toEqual(['Select an address']);
        expectNothingCharged();
    });

    it.each([
        ['a B2B shop', PAY_NOW_VALUES, true],
        ['a subscription', NEW_VALUES, false],
    ])('needs an address for %s too', async (_case, values, isB2b) => {
        page.isB2b = isB2b;
        page.addresses = loaded();
        const { error } = await submitNewOrder(values);
        expect(error).toEqual([expect.stringContaining('no saved address')]);
        expectNothingCharged();
    });

    // The size box stays empty while the sizes load and when none is active.
    it.each([
        ['no size is listed', []],
        ['no size is active', [{ ...SIZE_500G, is_active: 0 }]],
    ])('refuses before any debit when a sized product has no size picked and %s', async (_case, sizes) => {
        page.sizes = sizes;
        const { error } = await submitNewOrder(SIZED_VALUES);
        expect(error).toEqual(['Select a variant for this variable product.']);
        expectNothingCharged();
    });

    it('charges for the picked size and then creates the order with it', async () => {
        page.sizes = [SIZE_500G];
        expect(await submitNewOrder({ ...SIZED_VALUES, variant_id: 5 })).toEqual({ error: [], info: [] });
        expect(page.debitWallet).toHaveBeenCalledTimes(1);
        expect(page.debitWallet.mock.calls[0][0]).toMatchObject({ user_id: 501, amount: 450 });
        expect(page.createOrder).toHaveBeenCalledTimes(1);
        expect(page.createOrder.mock.calls[0][0]).toMatchObject({ product_id: 11, variant_id: 5, price: 450, trasation_id: 900 });
    });

    it('leaves deleted addresses out of the dropdown', () => {
        page.formValues = NEW_VALUES;
        page.addresses = loaded(HOME, DELETED);
        const html = render(CreateOrderPage);
        expect(html).toContain('Green Heights');
        expect(html).not.toContain('Old Towers');
    });
});
