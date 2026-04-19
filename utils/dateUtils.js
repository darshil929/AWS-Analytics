const { DateTime } = require('luxon');

function normalizeToKolkataDate(dateInput) {
  if (!dateInput) {
    return null;
  }

  let dt;
  
  if (typeof dateInput === 'string') {
    dt = DateTime.fromISO(dateInput, { zone: 'Asia/Kolkata' });
  } else if (dateInput instanceof Date) {
    dt = DateTime.fromJSDate(dateInput, { zone: 'Asia/Kolkata' });
  } else {
    return null;
  }

  if (!dt.isValid) {
    return null;
  }

  return dt.toFormat('yyyy-MM-dd');
}

function getRetentionWindow() {
  const newest = DateTime.now().setZone('Asia/Kolkata');
  const oldest = newest.minus({ days: 30 });

  return { 
    oldestDate: oldest.toFormat('yyyy-MM-dd'),
    newestDate: newest.toFormat('yyyy-MM-dd'),
    retentionDays: 30
  };
}

function isDateInRetentionWindow(dateStr) {
  const { oldestDate, newestDate } = getRetentionWindow();
  return dateStr >= oldestDate && dateStr <= newestDate;
}

function getYesterdayDate() {
  return DateTime.now()
    .setZone('Asia/Kolkata')
    .minus({ days: 1 })
    .toFormat('yyyy-MM-dd');
}

function getCurrentDate() {
  return DateTime.now()
    .setZone('Asia/Kolkata')
    .toFormat('yyyy-MM-dd');
}

module.exports = {
  normalizeToKolkataDate,
  getRetentionWindow,
  isDateInRetentionWindow,
  getYesterdayDate,
  getCurrentDate
};
