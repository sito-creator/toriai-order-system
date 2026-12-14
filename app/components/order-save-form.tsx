'use client';
import type {ReactNode} from 'react';
import {saveOrder} from '@/app/actions/save-order';
import SaveForm from '@/app/components/save-form';
export default function OrderSaveForm({id=null,children}:{id?:string|null;children:ReactNode}) {
    return <SaveForm action={async form => {
        const orderDate = String(form.get('order_date') || '');
        const deliveryDate = String(form.get('delivery_date') || '');
        if (orderDate && deliveryDate && deliveryDate < orderDate &&
            !window.confirm('希望納品日が受注日より前です。この日付で保存しますか？')) {
            return {cancelled: true};
        }
        return saveOrder(id, form);
    }} successPath={id?`/orders/${id}`:'/orders'}>{children}</SaveForm>;
}
