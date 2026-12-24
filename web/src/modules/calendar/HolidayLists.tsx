// Start the holiday list from a public one, as Google Calendar offers holidays by country.
import { DownOutlined } from '@ant-design/icons';
import { App, Button, Dropdown } from 'antd';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';

const LISTS = [{ key: 'us_federal', label: 'United States federal holidays' }, { key: 'california_state', label: 'California state holidays' }];

export function HolidayListButton() {
  const { can } = useMeta();
  const { modal, message } = App.useApp();
  if (!can('agency_holiday.create') || !can('agency_holiday.delete')) return null;
  const replaceWith = (key: string, label: string) => modal.confirm({
    title: `Use ${label}?`, content: 'The public holidays on your list will be replaced. Holidays you added yourself will stay.', okText: 'Replace',
    onOk: async () => {
      try { await api('/api/actions/use_holiday_list', { json: { list: key } }); void message.success('Holiday list saved'); }
      catch (error) { void message.error((error as Error).message); }
    },
  });
  return <Dropdown menu={{ items: LISTS, onClick: ({ key }) => replaceWith(key, LISTS.find((l) => l.key === key)!.label) }} trigger={['click']}><Button>Use public holidays <DownOutlined /></Button></Dropdown>;
}
