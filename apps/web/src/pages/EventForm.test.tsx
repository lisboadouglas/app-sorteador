import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EventForm } from './EventForm';

function setup() {
  const onSubmit = vi.fn();
  render(<EventForm submitLabel="Criar evento" onSubmit={onSubmit} />);
  return onSubmit;
}

describe('EventForm deadline rule', () => {
  it('prefills the deadline with eventDate - 5 days', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Data do evento'), { target: { value: '2026-12-24' } });
    expect((screen.getByLabelText('Prazo para cadastro') as HTMLInputElement).value).toBe('2026-12-19');
  });

  it('shows a live error and blocks submit when the deadline is too late', async () => {
    const onSubmit = setup();
    fireEvent.change(screen.getByLabelText('Nome do evento'), { target: { value: 'Natal' } });
    fireEvent.change(screen.getByLabelText('Data do evento'), { target: { value: '2026-12-24' } });
    fireEvent.change(screen.getByLabelText('Prazo para cadastro'), { target: { value: '2026-12-20' } });
    expect(await screen.findByText(/prazo de cadastro deve ser até 19 de dezembro de 2026/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Criar evento' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits parsed values when valid', async () => {
    const onSubmit = setup();
    fireEvent.change(screen.getByLabelText('Nome do evento'), { target: { value: 'Natal' } });
    fireEvent.change(screen.getByLabelText('Data do evento'), { target: { value: '2026-12-24' } });
    fireEvent.change(screen.getByLabelText(/Valor sugerido/), { target: { value: '49,90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar evento' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ name: 'Natal', eventDate: '2026-12-24', signupDeadline: '2026-12-19', giftValue: 49.9 });
  });
});

describe('EventForm past dates and copy', () => {
  it('blocks a past event date and a past deadline with clear messages', async () => {
    const onSubmit = vi.fn();
    render(<EventForm submitLabel="Criar evento" onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Data do evento'), { target: { value: '2020-01-30' } });
    expect(await screen.findByText('A data do evento já passou. Escolha uma data futura.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Prazo para cadastro'), { target: { value: '2020-01-10' } });
    expect(await screen.findByText('O prazo de cadastro não pode ser anterior a hoje.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Criar evento' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('states the 23h59 Brasília closing time', () => {
    render(<EventForm submitLabel="Criar evento" onSubmit={vi.fn()} />);
    expect(screen.getByText(/23h59 \(horário de Brasília\)/)).toBeTruthy();
  });
});
