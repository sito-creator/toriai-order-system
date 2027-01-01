export function japanDate(now:Date=new Date()) {
    return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function isInvoiceOverdue(dueDate:string|null|undefined,now:Date=new Date()) {
    return !!dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && dueDate<japanDate(now);
}

export function invoiceDisplayStatus(invoice:{status?:string|null;due_date?:string|null},now:Date=new Date()) {
    const status=invoice.status || '下書き';
    return ['発行済','送付済','期日超過'].includes(status) &&
        (status==='期日超過' || isInvoiceOverdue(invoice.due_date,now)) ? '期日超過' : status;
}
