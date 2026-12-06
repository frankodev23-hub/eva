const origin = "https://5616726.app.netsuite.com";
const search = `${origin}/app/common/search/searchresults.nl`;

export const netSuiteReportSources = {
  creditDetails: `${search}?scrollid=2870&searchid=2870&refresh=&whence=`,
  products: `${search}?searchtype=Item&searchid=2868`,
  customers: `${origin}/app/common/entity/custjoblist.nl?searchtype=Customer&searchid=2865&Customer_STAGE=CUSTOMER`,
  purchases: `${search}?searchid=2869`,
};
