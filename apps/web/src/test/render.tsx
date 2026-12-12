import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { App } from '../App';
import { OrganizerProvider } from '../session';

export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <OrganizerProvider>
        <App />
      </OrganizerProvider>
    </MemoryRouter>,
  );
}
