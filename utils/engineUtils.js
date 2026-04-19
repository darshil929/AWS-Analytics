function getEngineCategory(engine) {
  if (!engine) return 'rds';
  
  const engineLower = engine.toLowerCase();
  
  if (engineLower.includes('aurora')) {
    return 'aurora';
  }
  
  if (engineLower === 'docdb' || engineLower.includes('documentdb')) {
    return 'docdb';
  }
  
  return 'rds';
}

module.exports = {
  getEngineCategory
};
