'use strict';

(() => {
  const groups = [
    ['外匯', [
      ['USD/JPY', '美元 / 日圓'],
      ['GBP/USD', '英鎊 / 美元'],
      ['USD/CAD', '美元 / 加幣'],
      ['AUD/USD', '澳幣 / 美元'],
      ['USD/CHF', '美元 / 瑞郎'],
      ['USD/HKD', '美元 / 港幣'],
      ['USD/SGD', '美元 / 新加坡幣'],
      ['AUD/JPY', '澳幣 / 日圓'],
      ['GBP/AUD', '英鎊 / 澳幣'],
      ['EUR/GBP', '歐元 / 英鎊'],
      ['USD/MXN', '美元 / 墨西哥披索'],
      ['NZD/USD', '紐幣 / 美元'],
      ['USD/SEK', '美元 / 瑞典克朗'],
    ]],
    ['貴金屬', [
      ['XAU/USD', '黃金 / 美元'],
      ['XAG/USD', '白銀 / 美元'],
    ]],
  ];

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = groups;
    return;
  }

  for (const id of ['pair', 'rp-pair']) {
    const select = document.getElementById(id);
    if (!select) continue;
    for (const [label, instruments] of groups) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const [pair, name] of instruments) {
        group.append(new Option(id === 'pair' ? `${pair} · ${name}` : pair, pair));
      }
      select.append(group);
    }
  }
})();
