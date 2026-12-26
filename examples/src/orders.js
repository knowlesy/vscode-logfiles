// A made-up file for the links in logs/shop.log to open.
function loadOrder(id) {
  if (!id) {
    throw new Error('An order needs an ID');
  }
  return { id, items: [] };
}

function checkout(request) {
  const order = loadOrder(request.id);
  return order.items.length;
}

module.exports = { checkout };
