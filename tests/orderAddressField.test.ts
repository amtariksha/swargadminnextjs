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
    // What the page handed to react-hook-form.
    resolver: undefined as unknown,
    addressOptions: undefined as unknown,
    onSubmit: undefined as unknown,
    updateOrder: vi.fn(),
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

vi.mock('next/navigation', () => ({
    useParams: () => ({ id: '27486' }),
    useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
    useSearchParams: () => new URLSearchParams('user_id=501'),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
    ...await importOriginal<typeof import('@tanstack/react-query')>(),
    useQuery: () => ({ data: { is_b2b: false }, isFetching: false, isError: false }),
}));
vi.mock('@/hooks/useData', () => ({
    useUsers: () => ({ data: [{ id: 501, name: 'Test Customer', phone: '9000000000' }] }),
    useProducts: () => ({ data: [{ id: 7, title: 'A2 Milk', price: 64, tax: 0, subscription: 1 }] }),
    useDrivers: () => ({ data: [] }),
    useAddTransaction: () => ({ mutateAsync: vi.fn() }),
    useUserAddresses: () => ({ data: [{ id: 88, flat_no: 'B-204', apartment_name: 'Green Heights' }] }),
}));
vi.mock('@/hooks/useVariations', () => ({ useVariants: () => ({ data: [] }) }));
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
        useCreateOrder: idle,
    };
});

const EMPTY_CHOICE = '>Select address</option>';
const EDIT_VALUES = { qty: 2, order_amount: 128, status: 1, order_status: 0, subscription_type: 3, start_date: '2026-12-13', end_date: '' };
const NEW_VALUES = { user_id: 501, product_id: 7, qty: 1, start_date: '2026-12-13', subscription_type: 3, status: 1, order_status: 0, order_type: 1 };

const render = (Page: ComponentType): string => renderToStaticMarkup(createElement(Page));

/** Submits what the last rendered page registered, with the address select on `selected`. */
async function submitWithAddress(values: FieldValues, selected: string): Promise<FieldErrors> {
    let errors: FieldErrors = {};
    const form = createFormControl({
        resolver: page.resolver as Resolver, defaultValues: values, shouldFocusError: false,
    });
    const field = form.register('address_id', page.addressOptions as RegisterOptions);
    field.ref({ name: 'address_id', type: 'select-one', value: selected });
    await form.handleSubmit(page.onSubmit as Submit, (invalid) => { errors = invalid; })();
    return errors;
}

/** The request body as axios sends it: undefined keys are gone. */
const sentBody = (): Record<string, unknown> => JSON.parse(JSON.stringify(page.updateOrder.mock.calls[0][0]));

beforeEach(() => {
    page.order = { ...EDIT_VALUES, id: 27486, user_id: 501, address_id: null };
    page.formValues = {};
    page.errors = null;
    page.updateOrder.mockReset();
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
});
