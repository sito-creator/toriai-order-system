const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s_()（）-]/g, '');
export function isOutgoingBankColumn(value: string) {
    return /出金|引出|払出|支出|支払|手数料|残高|withdraw|debit|balance/.test(normalized(value));
}

export function detectBankColumns(headers: string[]) {
    const one = (test: (header: string) => boolean) => {
        const matches = headers.flatMap((header, index) => test(normalized(header)) ? [index] : []);
        return matches.length === 1 ? matches[0] : -1;
    };
    const deposit = one(header => !isOutgoingBankColumn(header) && /入金|預入|お預り|お預かり|deposit|credit/.test(header));
    const hasDeposit = headers.some(header => !isOutgoingBankColumn(header) && /入金|預入|お預り|お預かり|deposit|credit/.test(normalized(header)));
    // A generic amount beside withdrawal/deposit columns is ambiguous: require a choice.
    const generic = !hasDeposit && !headers.some(isOutgoingBankColumn)
        ? one(header => /^(?:金額|取引金額|amount|transactionamount)$/.test(header)) : -1;
    return {
        date: one(header => /日付|取引日|年月日|date/.test(header)),
        amount: hasDeposit ? deposit : generic,
        description: one(header => /摘要|内容|備考|description|memo/.test(header)),
    };
}
