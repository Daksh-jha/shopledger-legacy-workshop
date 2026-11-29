var test = require('node:test');
var assert = require('node:assert/strict');

var pricing = require('../lib/pricing');
var invoice = require('../lib/invoice');
var reports = require('../lib/reports');

function riceItem() {
  return {
    id: 1,
    name: 'Rice',
    sku: 'RICE-1',
    hsn: '1006',
    price: 1000,
    qty: 1
  };
}

function billedOrder(coupon) {
  var items = [riceItem()];
  var totals = pricing.computeTotals(items, coupon || '');

  return {
    id: 1001,
    date: '01/01/2026',
    customer: 'In-memory customer',
    status: 'completed',
    paymentMode: 'cash',
    coupon: coupon || '',
    items: items,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  };
}

test('CURRENT BEHAVIOUR: order pricing uses the HSN slab and applies coupon discount before GST', function () {
  var totals = pricing.computeTotals([riceItem()], 'SAVE10');

  assert.deepEqual({
    subtotal: totals.subtotal,
    discount: totals.discount,
    taxable: totals.taxable,
    tax: totals.tax,
    cgst: totals.cgst,
    sgst: totals.sgst,
    total: totals.total,
    lineGstPercent: totals.lines[0].gstPercent
  }, {
    subtotal: 1000,
    discount: 100,
    taxable: 900,
    tax: 45,
    cgst: 22.5,
    sgst: 22.5,
    total: 945,
    lineGstPercent: 5
  });
});

test('EXPECTED BEHAVIOUR: invoice reproduces the billed order totals and HSN tax breakdown', function () {
  var order = billedOrder('SAVE10');
  var figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    subtotal: figures.subtotal,
    discount: figures.discount,
    tax: figures.tax,
    cgst: figures.cgst,
    sgst: figures.sgst,
    total: figures.total,
    lineGstPercent: figures.rows[0].gstPercent,
    lineGross: figures.rows[0].line,
    lineDiscount: figures.rows[0].discount,
    lineTaxable: figures.rows[0].taxable,
    lineTax: figures.rows[0].lineTax
  }, {
    subtotal: order.subtotal,
    discount: order.discount,
    tax: order.tax,
    cgst: 22.5,
    sgst: 22.5,
    total: order.total,
    lineGstPercent: 5,
    lineGross: 1000,
    lineDiscount: 100,
    lineTaxable: 900,
    lineTax: 45
  });
});

test('EXPECTED BEHAVIOUR: invoice retains a dash for a missing HSN and uses the default tax slab', function () {
  var item = riceItem();
  delete item.hsn;
  var figures = invoice.computeInvoiceFigures({ items: [item] });

  assert.deepEqual({
    hsn: figures.rows[0].hsn,
    lineGstPercent: figures.rows[0].gstPercent,
    lineTax: figures.rows[0].lineTax
  }, {
    hsn: '-',
    lineGstPercent: 18,
    lineTax: 180
  });
});

test('EXPECTED BEHAVIOUR: invoice uses the same HSN slab as order pricing when gstRate is absent', function () {
  var figures = invoice.computeInvoiceFigures(billedOrder(''));

  assert.deepEqual({
    subtotal: figures.subtotal,
    tax: figures.tax,
    cgst: figures.cgst,
    sgst: figures.sgst,
    total: figures.total,
    lineGstPercent: figures.rows[0].gstPercent,
    lineTax: figures.rows[0].lineTax
  }, {
    subtotal: 1000,
    tax: 50,
    cgst: 25,
    sgst: 25,
    total: 1050,
    lineGstPercent: 5,
    lineTax: 50
  });
});

test('EXPECTED BEHAVIOUR: invoice uses the same SAVE10 discount and totals as the billed order', function () {
  var order = billedOrder('SAVE10');
  var figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    billedDiscount: order.discount,
    billedTax: order.tax,
    billedTotal: order.total,
    invoiceDiscount: figures.discount,
    invoiceTax: figures.tax,
    invoiceTotal: figures.total
  }, {
    billedDiscount: 100,
    billedTax: 45,
    billedTotal: 945,
    invoiceDiscount: 100,
    invoiceTax: 45,
    invoiceTotal: 945
  });
});

test('EXPECTED BEHAVIOUR: GST reconciliation matches the invoice to the billed order', function () {
  var order = billedOrder('SAVE10');
  var result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.deepEqual({
    ledgerTax: result.rows[0].ledgerTax,
    invoiceTax: result.rows[0].invoiceTax,
    ledgerTotal: result.rows[0].ledgerTotal,
    invoiceTotal: result.rows[0].invoiceTotal,
    delta: result.rows[0].delta,
    matched: result.rows[0].matched
  }, {
    ledgerTax: 45,
    invoiceTax: 45,
    ledgerTotal: 945,
    invoiceTotal: 945,
    delta: 0,
    matched: true
  });
});

test('EXPECTED BEHAVIOUR: rendered invoice matches ledger total without a reconciliation warning', function () {
  var html = invoice.render(billedOrder('SAVE10'));

  assert.match(html, /Invoice Total<\/td><td class="r">₹945\.00/);
  assert.match(html, /<td class="r">5%<\/td><td class="r">₹45\.00/);
  assert.match(html, /Coupon discount: -₹100\.00 · Taxable: ₹900\.00/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice:/);
});
